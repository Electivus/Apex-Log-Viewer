import assert from 'node:assert/strict';
import test from 'node:test';

import { buildMap, buildSteps, METRICS, readTransaction } from '../src/executionMap/index.ts';
import {
  block,
  CALLER,
  FSL,
  logged,
  logOf,
  names,
  query,
  read,
  save,
  SKIPPED,
  soqlTotal,
  sumsOf,
  total,
  totals,
  used,
  VISIT,
  type Lines
} from './support/executionMapLogs.ts';

const METHOD = 'METHOD_ENTRY|[1]|01p1|Caller.run()';
const METHOD_END = METHOD.replace('ENTRY', 'EXIT');
const ENGINE = 'METHOD_ENTRY|[1]|01p2|FSL.Engine.run()';
const PACKAGE = 'ENTERING_MANAGED_PKG|FSL';
const TRIGGER = 'CODE_UNIT_STARTED|[EXTERNAL]|01q1|CaseTrigger on Case trigger event BeforeUpdate';
const TRIGGER_END = 'CODE_UNIT_FINISHED|CaseTrigger';
const COUNTER = 'FLOW_START_INTERVIEW_LIMIT_USAGE|SOQL queries:';
const soqlOf = (org: number, fsl: number) => totals([org, org], [fsl, fsl]);

function linesOfEach(lines: Lines, org: number, fsl: number): number[] {
  const tx = read('EXECUTION_STARTED', soqlOf(0, 0), lines, soqlOf(org, fsl));
  return [0, FSL].map(account => tx.accounts[account]!.reconciliation.soql.logged);
}

test('a package with limits of its own has its own account', () => {
  const tx = readTransaction(VISIT);
  assert.deepEqual(
    tx.accounts.map(account => account.name),
    [null, 'FSL']
  );
  assert.deepEqual(used(tx), [
    ['Agenda', 1, 0],
    ['OnDelete', 1, 0]
  ]);
  // The log names the class of the package before anything says that FSL is one, and its triggers not at all.
  assert.deepEqual(used(tx, 'soql', FSL), [
    ['FSL', 1, 62],
    ['ServiceAppointment', 1, 0],
    ['AssignedResource', 1, 0]
  ]);
  for (const [metric, org, fsl] of [
    ['soql', 2, 65],
    ['rows', 5, 5],
    ['dml', 1, 1],
    ['dmlRows', 1, 1],
    ['cpu', 20, 20] // one limit for the org and its packages
  ] as const) {
    assert.deepEqual(
      tx.accounts.map(({ limits }) => limits[metric].used),
      [org, fsl],
      metric
    );
  }
  assert.ok(tx.accounts.every(({ reconciliation }) => METRICS.every(metric => reconciliation[metric].over === 0)));
  for (const [account, soql] of [
    [0, 2],
    [FSL, 65]
  ] as const) {
    const cards = buildMap(tx, 'entities', account).cards.reduce((sum, card) => sum + card.own.soql, 0);
    assert.deepEqual([cards, buildSteps(tx, 'soql', account)[0]!.total], [soql, soql]);
  }
});

test('a cut line counts toward its package', () => {
  const whole = '|Op:Delete|Type:AssignedResource|Rows:1\n';
  assert.ok(VISIT.includes(whole));
  const tx = readTransaction(VISIT.replace(whole, `|Op:Delete|Type:Assigned\n${SKIPPED}\n`));
  assert.deepEqual(
    [sumsOf(tx, 'dml'), sumsOf(tx, 'dmlRows')],
    [
      [1, 0, 0],
      [1, 0, 0]
    ]
  );
  assert.deepEqual(
    [sumsOf(tx, 'dml', FSL), sumsOf(tx, 'dmlRows', FSL)],
    [
      [1, 0, 0],
      [0, 1, 0]
    ]
  );
});

test('the exit line of a method corrects the package of what ran inside it', () => {
  const entry = 'METHOD_ENTRY|[2]|01p2|ConnectApi.OmniDesignerConnect.integrationProcedureExecute(String)';
  const inside = 'CONSTRUCTOR_ENTRY|[3]|01p3|<init>()|FSL.Engine';
  const tx = read('EXECUTION_STARTED', entry, inside, 'METHOD_EXIT|[2]|FSL.Engine');
  assert.deepEqual(names(tx), [null, null, 'FSL.Engine']);
});

test('the totals decide whose each line is', () => {
  const units = [
    'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Caller.run()',
    'CODE_UNIT_STARTED|[EXTERNAL]|apex://CallerCtrl/ACTION$run',
    'CODE_UNIT_STARTED|[EXTERNAL]|066000000000001|VF: /apex/CallerPage',
    'CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex',
    'USER_INFO|[EXTERNAL]|005000000000001|a log with no units'
  ];
  const cases: [string, Lines, number[]][] = [
    ['a method keeps its line while it fits', [METHOD, PACKAGE, query()], [1, 0]],
    ['and loses it when it does not', [METHOD, PACKAGE, query()], [0, 1]],
    ...units.map((unit): [string, Lines, number[]] => [unit, [unit, query(), query(), query()], [1, 2]]),
    ['a page of a package', ['CODE_UNIT_STARTED|[EXTERNAL]|066000000000001|VF: /apex/FSL__Gantt', query()], [0, 1]],
    ['a component of a package', ['CODE_UNIT_STARTED|[EXTERNAL]|apex://FSL.GanttCtrl/ACTION$load', query()], [0, 1]],
    ['a constructor of the org', [ENGINE, 'CONSTRUCTOR_ENTRY|[1]|01p3|<init>()|MyRule', query()], [1, 0]],
    ['a method of the org', [ENGINE, 'METHOD_ENTRY|[1]|01p3|MyRule.Filter.apply(Id)', query()], [1, 0]],
    ['a package that shares the limits of the org', [ENGINE, 'ENTERING_MANAGED_PKG|vlocity_cmt', query()], [1, 0]]
  ];
  for (const [name, lines, [org, fsl]] of cases) {
    assert.deepEqual(linesOfEach(lines, org!, fsl!), [org, fsl], name);
  }
  const job = ['CODE_UNIT_STARTED|[EXTERNAL]|01p2|FSL.Engine', query()];
  assert.deepEqual(linesOfEach(job, 5, 5), [0, 1], 'both have room, and the job is of FSL');
  assert.deepEqual(linesOfEach([METHOD, PACKAGE, query()], 1, 5), [1, 0], 'FSL has room, and the method comes first');
});

test('each component pays in the account where its lines ran', () => {
  const twoSaves = [save('Case', query()), save('Order', query())];
  const cases: [string, Lines, [string | null, number, number][], [string | null, number, number][]][] = [
    [
      'two saves of FSL',
      [twoSaves, soqlOf(0, 2)],
      [],
      [
        ['Case', 1, 0],
        ['Order', 1, 0]
      ]
    ],
    ['a save of each', [twoSaves, soqlOf(1, 1)], [['Order', 1, 0]], [['Case', 1, 0]]],
    [
      'two saves of the org',
      [twoSaves, soqlOf(2, 0)],
      [
        ['Case', 1, 0],
        ['Order', 1, 0]
      ],
      []
    ],
    [
      'a method of the package leaves the org to the line before it',
      [save('Case', query()), ENGINE, query(), soqlOf(1, 1)],
      [['Case', 1, 0]],
      [['FSL', 1, 0]]
    ],
    [
      'a method keeps its line and the hidden one goes to the package',
      [METHOD, PACKAGE, query(), save('Case', query()), soqlOf(1, 1)],
      [['Caller', 1, 0]],
      [['Case', 1, 0]]
    ],
    [
      'a method that enters its own package is still of it',
      [ENGINE, PACKAGE, query(), ENGINE.replace('ENTRY', 'EXIT'), save('Case', query(5)), totals([1, 5], [1, 5])],
      [['Case', 1, 0]],
      [['FSL', 1, 0]]
    ],
    [
      'after the last total of a package',
      [soqlOf(0, 0), query(), save('Visit', query())],
      [[null, 1, 0]],
      [['Visit', 1, 0]]
    ],
    [
      'a total with room wins over an account with no more totals',
      [soqlOf(0, 0), save('Case', query()), soqlOf(1, 0)[0]],
      [['Case', 1, 0]],
      []
    ],
    [
      'a line waits for the next block of its package',
      ['DML_BEGIN|[2]|Op:Update|Type:Case|Rows:1', query(), soqlOf(0, 1)[0], 'DML_END|[2]', soqlOf(0, 1)],
      [],
      [['Case', 1, 0]]
    ],
    [
      'the counter of a flow says nothing of a hidden line',
      [save('Visit', query(), `${COUNTER} 0 out of 100`), soqlOf(0, 1)],
      [],
      [['Visit', 1, 0]]
    ],
    [
      'the counter of a flow already has the line of the org',
      [save('Case', query(), `${COUNTER} 1 out of 100`), soqlOf(1, 0)],
      [['Case', 1, 0]],
      []
    ],
    [
      'a line moves when a flow shows that the org ran it',
      [save('Case', query(), `${COUNTER} 1 out of 100`), save('Order', query()), soqlOf(1, 1)],
      [['Case', 1, 0]],
      [['Order', 1, 0]]
    ],
    [
      'what no line states is not put on the package of another',
      [METHOD, PACKAGE, soqlOf(3, 5)],
      [['Caller', 0, 3]],
      [['FSL', 0, 5]]
    ],
    [
      'what a package used is not put on a flow that ran before it',
      [METHOD, save('Order', 'FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEWS_END|1'), PACKAGE, soqlOf(0, 62)],
      [],
      [['FSL', 0, 62]]
    ],
    [
      'a line of a package does not take what a later flow used',
      [
        [METHOD, PACKAGE, query(), 'FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEW_BEGIN|abc|Order_Flow'],
        [`${COUNTER} 0 out of 100`, 'FLOW_BULK_ELEMENT_LIMIT_USAGE|1 SOQL queries, total 1 out of 100'],
        ['FLOW_START_INTERVIEW_END|abc|Order_Flow', 'FLOW_START_INTERVIEWS_END|1', soqlOf(1, 1)]
      ],
      [['Order_Flow', 0, 1]],
      [['Caller', 1, 0]]
    ],
    [
      'a line that no total holds ran in the account that restarted',
      [soqlOf(0, 5), save('Case', query(), query()), soqlOf(0, 1)],
      [],
      [
        [null, 0, 5],
        ['Case', 2, 0]
      ]
    ]
  ];
  for (const [name, lines, org, fsl] of cases) {
    const tx = read('EXECUTION_STARTED', lines);
    assert.deepEqual([used(tx), used(tx, 'soql', FSL)], [org, fsl], name);
  }
});

test('the rows of a query help to say whose it is', () => {
  const cases: [string, number[], [number, number], [number, number], number[][]?][] = [
    ['it goes where its rows fit too', [100, 5], [1, 5], [1, 100]],
    ['it fits in both, but then the next one would fit in none', [3, 5], [1, 5], [1, 3]],
    ['the one with more rows chooses first', [0, 1], [1, 1], [1, 0]],
    [
      'also when it does not fit whole',
      [0, 2],
      [0, 5],
      [1, 2],
      [
        [1, 0],
        [1, 2]
      ]
    ],
    ['also among four', [1, 1, 3, 0], [2, 3], [2, 2]],
    ['it moves when another fits only in its place', [3, 2, 2], [2, 4], [1, 3]],
    [
      'it goes where the query fits when its rows fit nowhere',
      [47, 5],
      [1, 5],
      [1, 1],
      [
        [1, 5],
        [1, 47]
      ]
    ]
  ];
  for (const [name, rows, org, fsl, expected = [org, fsl]] of cases) {
    const tx = read(
      'EXECUTION_STARTED',
      rows.map(count => query(count)),
      totals(org, fsl)
    );
    assert.deepEqual(
      [logged(tx), logged(tx, FSL)].map(each => each.slice(0, 2)),
      expected,
      name
    );
  }
  const count = query(5, 'SELECT COUNT() FROM Case');
  for (const lines of [
    [count, query(5)],
    [query(5), count]
  ]) {
    const tx = read('EXECUTION_STARTED', lines, totals([1, 5], [1, 1]));
    assert.deepEqual(
      [sumsOf(tx, 'rows'), sumsOf(tx, 'rows', FSL)],
      [
        [5, 0, 0],
        [1, 0, 0]
      ],
      'a count uses one row'
    );
  }
});

test('the rows of a subquery go to the query of the package', () => {
  const subquery = query(1, 'SELECT Id, (SELECT Id FROM Tasks) FROM Case', 1);
  const tx = read('EXECUTION_STARTED', save('Case', subquery), METHOD, PACKAGE, totals([0, 0], [1, 4]));
  assert.deepEqual(used(tx, 'rows', FSL), [['Case', 1, 3]]);
});

test('a counter that restarts has room for the lines of its new context', () => {
  const both = read('EXECUTION_STARTED', soqlOf(5, 5), save('Case', query(), query()), soqlOf(1, 1));
  const each = [0, FSL].map(account => {
    const { logged: lines, over } = both.accounts[account]!.reconciliation.soql;
    return [lines, over];
  });
  assert.deepEqual(each, [
    [1, 0],
    [1, 0]
  ]);

  const inTrigger = read('EXECUTION_STARTED', soqlOf(5, 5), [TRIGGER, query(), query(), TRIGGER_END], soqlOf(1, 0));
  const ofTrigger = inTrigger.accounts.map(({ reconciliation: { soql } }) => [soql.logged, soql.over]);
  assert.deepEqual(
    ofTrigger,
    [
      [2, 0],
      [0, 0]
    ],
    'a line that no total holds stays with its trigger'
  );

  const before = read(
    ['EXECUTION_STARTED', totals([5, 50], [0, 0]), METHOD, query(50), METHOD_END],
    [TRIGGER, query(5), TRIGGER_END, totals([1, 5], [1, 10])]
  );
  const lines = used(before).flatMap(([name, inLines]) => (inLines > 0 ? [[name, inLines]] : []));
  assert.deepEqual(
    lines,
    [
      ['CaseTrigger', 1],
      ['Caller', 1]
    ],
    'a method from before a restart'
  );

  const rowsInNoTotal = read(CALLER, query(50), TRIGGER, query(5), totals([2, 5], [1, 10]));
  assert.deepEqual(used(rowsInNoTotal), [
    ['Caller', 1, 0],
    ['CaseTrigger', 1, 0]
  ]);
});

test('a constructor that queried for a package stays a step', () => {
  const entry = 'CONSTRUCTOR_ENTRY|[2]|01p2|<init>()|FSL.Engine';
  const steps = (inside: Lines) => {
    const tx = read('EXECUTION_STARTED', METHOD, entry, inside, entry.replace('ENTRY', 'EXIT'), METHOD_END, [
      soqlTotal(1, 'FSL')
    ]);
    return buildSteps(tx, 'soql', FSL).map(step => [tx.nodes[step.node]!.name, step.own]);
  };
  assert.deepEqual(steps(query()).at(-1), ['FSL', 1]);
  assert.deepEqual(
    steps([]).map(([name]) => name),
    [null, 'Caller']
  );
});

test('only the block of the org states the CPU', () => {
  const tx = read(
    ['EXECUTION_STARTED', METHOD, block('FSL', { 'Maximum CPU time': 7 })],
    [total('Maximum CPU time', 8000), METHOD_END, 'EXECUTION_FINISHED']
  );
  for (const account of [0, FSL]) {
    const cards = buildMap(tx, 'entities', account).cards.reduce((sum, card) => sum + card.own.cpu, 0);
    assert.deepEqual([cards, tx.accounts[account]!.limits.cpu.used], [8000, 8000]);
  }
});

test('the curve of each account passes by its totals at their times', () => {
  const tx = read('EXECUTION_STARTED', save('Case', query(), `${COUNTER} 1 out of 100`), soqlOf(2, 3));
  const curves = tx.accounts.map(({ track }) => track.soql.map(([at, all]) => [at / 1e6, all]));
  assert.deepEqual(curves, [
    [
      [5, 1],
      [7, 2]
    ],
    [
      [3, 1],
      [8, 3]
    ]
  ]);
});

test('packages are in the order that the log names them, and take lines only when they used something', () => {
  const tx = read('EXECUTION_STARTED', soqlTotal(0, 'Idle'), soqlTotal(1, 'Busy'), save('Case', query()));
  assert.deepEqual(
    tx.accounts.map(({ name, limits }) => [name, limits.soql.used]),
    [
      [null, 0],
      ['Idle', 0],
      ['Busy', 2]
    ]
  );
});

test('a log that states no limits still counts its lines', () => {
  const unit = 'CODE_UNIT_STARTED|[EXTERNAL]|01p3|AgendaJob';
  const execute = 'METHOD_ENTRY|[1]|01p3|AgendaJob.execute(System.QueueableContext)';
  const tx = read('EXECUTION_STARTED', unit, execute, query(), execute.replace('ENTRY', 'EXIT'), 'EXECUTION_FINISHED');
  assert.deepEqual(used(tx), [['AgendaJob', 1, 0]]);
  assert.equal(tx.accounts.length, 1);
  assert.ok(METRICS.every(metric => tx.accounts[0].limits[metric].limit === null));
  assert.equal(tx.entry, 'queueable');
  assert.ok(names(tx).includes('AgendaJob'));
  const one = readTransaction(logOf(query()));
  assert.deepEqual([one.events, logged(one).slice(0, 2)], [1, [1, 1]], 'a log can have only one event');
});
