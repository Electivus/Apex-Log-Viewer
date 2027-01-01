import assert from 'node:assert/strict';
import test from 'node:test';

import { readTransaction } from '../src/executionMap/index.ts';
import {
  block,
  CALLOUT,
  caller,
  INFERRED,
  INSERT,
  logOf,
  MAX_SIZE,
  NEXT,
  NEXT_END,
  read,
  SELECT,
  SKIPPED,
  soqlTotal,
  sumsOf,
  total,
  used,
  type Lines
} from './support/executionMapLogs.ts';

const OUTER_FLOW = ['FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEW_BEGIN|id1|Outer'];
const INNER_FLOW = ['FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEW_BEGIN|id2|Inner'];
const INTERVIEW_END = 'FLOW_START_INTERVIEW_END|id2|Inner';
const FLOW_END = [INTERVIEW_END, 'FLOW_START_INTERVIEWS_END|1'];
const NEXT_INTERVIEW = 'FLOW_START_INTERVIEW_BEGIN|id3|Inner';
const PROCEDURE = 'METHOD_ENTRY|[4]|01p4|ConnectApi.OmniDesignerConnect.integrationProcedureExecute(String)';
const PROCEDURE_END = PROCEDURE.replace('ENTRY', 'EXIT');
const PACKAGE = 'ENTERING_MANAGED_PKG|vlocity_cmt';

const FROM_CUT = 'SOQL_EXECUTE_BEGIN|[8]|Aggregations:0|SELECT Id FROM Cas';

const counter = (used: number, label = 'SOQL queries') =>
  `FLOW_START_INTERVIEW_LIMIT_USAGE|${label}: ${used} out of 100`;

test('the use that no line states goes to what ran since the total before', () => {
  const cases: [string, Lines, [string, number, number][]][] = [
    [
      'a flow that ended receives nothing after the next total',
      [OUTER_FLOW, FLOW_END, soqlTotal(2), NEXT, soqlTotal(5), NEXT_END],
      [
        ['Outer', 0, 2],
        ['Next', 0, 3]
      ]
    ],
    [
      'a flow receives what was used until the first total after its end',
      [OUTER_FLOW, counter(2), FLOW_END, NEXT, soqlTotal(5), NEXT_END],
      [
        ['Caller', 0, 2],
        ['Outer', 0, 3]
      ]
    ],
    [
      'a flow inside another gives way to it when it ends',
      [OUTER_FLOW, soqlTotal(1), INNER_FLOW, soqlTotal(3), FLOW_END, soqlTotal(6), soqlTotal(10)].concat([
        FLOW_END,
        soqlTotal(15),
        soqlTotal(21)
      ]),
      [
        ['Caller', 0, 6],
        ['Outer', 0, 10],
        ['Inner', 0, 5]
      ]
    ],
    [
      'the deepest one that ran comes before a later one',
      [OUTER_FLOW, INNER_FLOW, FLOW_END, FLOW_END, PROCEDURE, PROCEDURE_END, soqlTotal(4)],
      [['Inner', 0, 4]]
    ],
    [
      'a package that is entered again receives what follows, until it ends',
      [PACKAGE, soqlTotal(2), PACKAGE, soqlTotal(5), PACKAGE, PACKAGE, soqlTotal(9), NEXT, soqlTotal(14), NEXT_END],
      [
        ['vlocity_cmt', 0, 9],
        ['Next', 0, 5]
      ]
    ],
    [
      'a package that is entered again after a method',
      [PACKAGE, soqlTotal(2), NEXT, NEXT_END, PACKAGE, soqlTotal(5), NEXT, NEXT_END, PACKAGE, soqlTotal(9)],
      [['vlocity_cmt', 0, 9]]
    ],
    [
      'only the package that is entered again',
      [PACKAGE, soqlTotal(1), 'ENTERING_MANAGED_PKG|other', soqlTotal(3), 'ENTERING_MANAGED_PKG|other'].concat([
        soqlTotal(6),
        PACKAGE,
        soqlTotal(10),
        PACKAGE,
        soqlTotal(15)
      ]),
      [
        ['vlocity_cmt', 0, 10],
        ['other', 0, 5]
      ]
    ],
    [
      'a package that is entered again at the end of a method receives the total after it',
      [NEXT, PACKAGE, soqlTotal(2), PACKAGE, NEXT_END, soqlTotal(5), soqlTotal(9)],
      [
        ['Caller', 0, 4],
        ['vlocity_cmt', 0, 5]
      ]
    ]
  ];
  for (const [name, steps, expected] of cases) {
    assert.deepEqual(used(caller(steps)), expected, name);
  }
});

test('what ended before the last total receives nothing of any limit', () => {
  for (const [name, start, end] of [
    ['Outer', OUTER_FLOW, FLOW_END],
    [null, PROCEDURE, PROCEDURE_END]
  ] as const) {
    for (const [metric, label] of INFERRED) {
      const tx = caller(start, end, total(label, 2), NEXT, total(label, 5), NEXT_END, total(label, 9));
      const expected = [
        ['Caller', 0, 4],
        [name, 0, 2],
        ['Next', 0, 3]
      ];
      assert.deepEqual(used(tx, metric), expected, metric);
    }
  }
});

test('the first counters of a flow charge every limit to what ran before it, or to who called it', () => {
  const limits = [
    ['soql', 'SOQL queries'],
    ['rows', 'SOQL query rows'],
    ['dml', 'DML statements'],
    ['dmlRows', 'DML rows'],
    ['callouts', 'Callouts']
  ] as const;
  for (const [metric, label] of limits) {
    const inner = [INNER_FLOW, counter(4, label), FLOW_END];
    for (const [name, start, end] of [
      ['Outer', OUTER_FLOW, FLOW_END],
      [null, PROCEDURE, PROCEDURE_END],
      ['vlocity_cmt', PACKAGE, []]
    ] as const) {
      assert.deepEqual(used(caller(start, end, inner), metric), [[name, 0, 4]], `${metric}, after ${name}`);
      assert.deepEqual(used(caller(start, inner, end), metric), [[name, 0, 4]], `${metric}, inside ${name}`);
    }
    assert.deepEqual(used(caller(inner), metric), [['Caller', 0, 4]], `${metric}, who called the flow`);
  }
});

test('the interviews of a flow after the first one reveal what the flow used', () => {
  const later = [INTERVIEW_END, NEXT_INTERVIEW, counter(5), FLOW_END];
  const ofInner = (before: number) => [
    ['Caller', 0, before],
    ['Inner', 0, 5 - before]
  ];
  const cases: [string, Lines, unknown[]][] = [
    ['nothing lost', [INNER_FLOW, counter(3), later], ofInner(3)],
    ['nothing says what ran before the flow', [INNER_FLOW, SKIPPED, later], [['Inner', 0, 5]]],
    ['a total before the flow', [soqlTotal(3), INNER_FLOW, SKIPPED, later], ofInner(3)],
    ['a package before the flow', [PACKAGE, INNER_FLOW, SKIPPED, later], [['Inner', 0, 5]]],
    ['a package that ended before the flow', [NEXT, PACKAGE, NEXT_END, INNER_FLOW, SKIPPED, later], [['Inner', 0, 5]]],
    [
      'the first interview lost its end',
      [INNER_FLOW, SKIPPED, NEXT_INTERVIEW, counter(5), FLOW_END],
      [['Inner', 0, 5]]
    ],
    [
      'the first interview lost its start',
      [INNER_FLOW[0]!, SKIPPED, INTERVIEW_END, NEXT_INTERVIEW, counter(5), FLOW_END],
      [['Inner', 0, 5]]
    ],
    [
      'the next interview lost its start',
      [INNER_FLOW, SKIPPED, INTERVIEW_END, SKIPPED, counter(5), FLOW_END],
      [['Inner', 0, 5]]
    ],
    [
      'only a second counter shows another interview',
      [INNER_FLOW, counter(3), SKIPPED, counter(5), FLOW_END],
      ofInner(3)
    ],
    [
      'an interview of a flow inside another one',
      [OUTER_FLOW, SKIPPED, INNER_FLOW, counter(3), FLOW_END, soqlTotal(5), FLOW_END],
      [
        ['Outer', 0, 3],
        ['Inner', 0, 2]
      ]
    ],
    [
      'an interview of another call of the flow',
      [INNER_FLOW, SKIPPED, FLOW_END, soqlTotal(3), INNER_FLOW, counter(5), FLOW_END],
      [
        ['Caller', 0, 2],
        ['Inner', 0, 3]
      ]
    ]
  ];
  for (const [name, steps, expected] of cases) {
    assert.deepEqual(used(caller(steps)), expected, name);
  }
});

test('each limit that the log kept of the first interview is of who called the flow', () => {
  const next = [INTERVIEW_END, NEXT_INTERVIEW, counter(5), counter(7, 'DML statements'), FLOW_END];
  const withoutDml = caller(INNER_FLOW, counter(3), SKIPPED, next);
  assert.deepEqual(used(withoutDml), [
    ['Caller', 0, 3],
    ['Inner', 0, 2]
  ]);
  assert.deepEqual(used(withoutDml, 'dml'), [['Inner', 0, 7]]);
  const withoutSoql = caller(INNER_FLOW, SKIPPED, counter(1, 'DML statements'), next);
  assert.deepEqual(used(withoutSoql), [['Inner', 0, 5]]);
  assert.deepEqual(used(withoutSoql, 'dml'), [
    ['Caller', 0, 1],
    ['Inner', 0, 6]
  ]);
});

test('a flow that nothing calls pays for what its first counters reveal', () => {
  for (const unit of ['EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex']) {
    const tx = read(unit, INNER_FLOW, counter(3), FLOW_END);
    assert.deepEqual(
      tx.spans.map(span => span.consumption[0]!.inferred.soql),
      [0, 3],
      unit
    );
  }
});

test('who can have used a limit of the org pays for what the first counters of a flow reveal', () => {
  const save = 'DML_BEGIN|[7]|Op:Insert|Type:Account|Rows:1';
  const unit = (text: string) => `CODE_UNIT_STARTED|[EXTERNAL]|${text}`;
  const method = 'METHOD_ENTRY|[2]|01p2|FSL.Inside.run()';
  const packageTrigger = unit('01q1|Trig on Account trigger event BeforeInsert|__sfdc_trigger/FSL/Trig');
  const cases: [Lines[], string, string][] = [
    [[method], 'apex', 'Caller'],
    [[save, packageTrigger], 'object', 'Account'],
    [[packageTrigger], 'object', 'Account'],
    [[unit('0661|VF: /apex/FSL__Gantt')], 'apex', 'Caller'],
    [[unit('apex://FSL.GanttCtrl/ACTION$load')], 'apex', 'Caller'],
    [[unit('EventService:FSL__Evt__e')], 'apex', 'Caller'],
    [[save, unit('01q1|FSL on Account trigger event BeforeInsert|__sfdc_trigger/FSL')], 'trigger', 'FSL'],
    [[unit('01p2|FSL.run()')], 'apex', 'FSL'],
    [[save, unit('Flow:Account')], 'object', 'Account'],
    [[unit('Flow:FSL')], 'object', 'FSL'],
    [['DML_BEGIN|[7]|Op:Insert|Type:FSL|Rows:1'], 'object', 'FSL'],
    [[method, 'DML_BEGIN|[7]|Op:Insert|Type:FSL__Job__c|Rows:1'], 'object', 'FSL__Job__c'],
    [[method, save, unit('Workflow:Account')], 'workflow', 'Account'],
    [[method, unit('Workflow:Account')], 'workflow', 'Account']
  ];
  for (const [calls, kind, name] of cases) {
    const tx = caller(soqlTotal(0, 'FSL'), calls, INNER_FLOW, counter(3), FLOW_END);
    const payer = tx.spans.find(span => span.consumption[0]!.inferred.soql === 3)!;
    assert.deepEqual({ ...tx.nodes[payer.node] }, { kind, name, remote: false }, JSON.stringify(calls));
  }
  const withoutCaller = read(method, soqlTotal(0, 'FSL'), INNER_FLOW, counter(3), FLOW_END);
  assert.deepEqual(used(withoutCaller), [['Inner', 0, 3]], 'nobody above it');
});

test('the launches that only a counter shows stay where the counter is', () => {
  for (const [kind, label] of [
    ['future', 'Future calls'],
    ['queueable', 'Jobs in queue']
  ] as const) {
    const inner = [INNER_FLOW, counter(2, label), FLOW_END];
    for (const steps of [inner, [OUTER_FLOW, inner, FLOW_END]]) {
      const tx = caller(steps);
      const launched = tx.dispatches.map(d => [d.kind, d.name, tx.nodes[tx.spans[d.span]!.node]!.name]);
      assert.deepEqual(launched, Array(2).fill([kind, null, 'Inner']));
    }
  }
});

test('the rows of a subquery go to who made it before who called a flow', () => {
  const query = [
    'SOQL_EXECUTE_BEGIN|[5]|Aggregations:1|SELECT Id, (SELECT Id FROM Contacts) FROM Account',
    'SOQL_EXECUTE_END|[5]|Rows:3'
  ];
  const tx = caller(NEXT, query, NEXT_END, INNER_FLOW, counter(7, 'SOQL query rows'), FLOW_END);
  assert.deepEqual(used(tx, 'rows'), [['Next', 3, 4]]);
});

test('a counter that restarts counts the lines of every limit once', () => {
  const lines = [SELECT, SELECT, INSERT, INSERT, CALLOUT, CALLOUT];
  const inLines = [2, 6, 2, 6, 2];
  INFERRED.forEach(([metric, label], i) => {
    const each = inLines[i]!;
    const tx = caller(total(label, 50), NEXT, lines, total(label, each + 1), lines, total(label, each), NEXT_END);
    assert.deepEqual(sumsOf(tx, metric), [2 * each, 51, 0], metric);
  });
});

test('lines that a restarted total does not hold ran before the restart', () => {
  const tx = caller(soqlTotal(5), SELECT, SELECT, SELECT, soqlTotal(2));
  assert.deepEqual(tx.accounts[0].reconciliation.soql, { logged: 3, inferred: 5, over: 0, stated: 2 });
  assert.deepEqual(
    tx.accounts[0].track.soql.map(([, all]) => all),
    [5, 6, 7, 8, 2]
  );
  assert.deepEqual(sumsOf(caller(soqlTotal(5), SELECT, SELECT, SELECT, soqlTotal(7)), 'soql'), [3, 5, 1]);
});

test('CPU is divided by the time that each component ran', () => {
  const cpu = (ms: number) => total('Maximum CPU time', ms);
  const restarted = caller(cpu(100), NEXT, SELECT, cpu(30), NEXT_END);
  assert.equal(restarted.accounts[0].reconciliation.cpu.inferred, 130);
  const tx = read('METHOD_ENTRY|[1]|01p1|Caller.run()', NEXT, SELECT, NEXT_END, cpu(8));
  assert.deepEqual(
    used(tx, 'cpu').map(([name, , ms]) => [name, ms]),
    [
      ['Caller', 4],
      ['Next', 4]
    ]
  );
});

test('a flow, a package and restarts in one log do not disturb one another', () => {
  const tx = caller(
    [OUTER_FLOW, FLOW_END, soqlTotal(4)],
    [PACKAGE, soqlTotal(6), PACKAGE, soqlTotal(9)],
    [NEXT, SELECT, SELECT, soqlTotal(3)],
    [PACKAGE, soqlTotal(4), PACKAGE, soqlTotal(6)],
    [SELECT, soqlTotal(1)],
    [NEXT_END, soqlTotal(2)]
  );
  assert.deepEqual(used(tx), [
    ['Caller', 0, 1],
    ['Outer', 0, 4],
    ['vlocity_cmt', 0, 8],
    ['Next', 3, 1]
  ]);
});

test('a package with limits of its own restarts and runs again in its account', () => {
  const again = caller('ENTERING_MANAGED_PKG|FSL', soqlTotal(2, 'FSL'), 'ENTERING_MANAGED_PKG|FSL', [
    soqlTotal(5, 'FSL'),
    soqlTotal(9, 'FSL')
  ]);
  assert.deepEqual(used(again, 'soql', 1), [
    ['Caller', 0, 4],
    ['FSL', 0, 5]
  ]);
  const engine = 'METHOD_ENTRY|[2]|01p2|FSL.Engine.run()';
  const restarted = caller(soqlTotal(5, 'FSL'), engine, SELECT, SELECT, SELECT, [
    soqlTotal(2, 'FSL'),
    engine.replace('ENTRY', 'EXIT')
  ]);
  assert.deepEqual(sumsOf(restarted, 'soql', 1), [3, 5, 0]);
});

test('a log cut inside a flow charges the same as a whole one', () => {
  const start = ['EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Caller.run()'];
  const insert = ['DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:1', 'CODE_UNIT_STARTED|[EXTERNAL]|Flow:Order'];
  const element = 'FLOW_ELEMENT_LIMIT_USAGE|2 SOQL queries, total 5 out of 100';
  for (const [before, payer] of [
    ['METHOD_ENTRY|[1]|01p1|Caller.run()', 'Caller'],
    [PACKAGE, 'vlocity_cmt'],
    [insert, 'Order']
  ] as const) {
    const steps = [start, before, INNER_FLOW, counter(3), element];
    const expected = [
      [payer, 0, 3],
      ['Inner', 0, 2]
    ];
    assert.deepEqual(used(read(steps)), expected);
    for (const cut of ['DML_BEG', 'DML_BEGIN|[8]|Op:Insert|Type:Cas', 'CALLOUT_REQUEST', FROM_CUT]) {
      for (const marker of ['', MAX_SIZE]) {
        const tx = readTransaction(`${logOf(steps)}16:00:00.9 (99000000)|${cut}${marker}`);
        assert.ok(tx.truncated);
        assert.deepEqual(used(tx), expected, `${payer}, ${cut}`);
      }
    }
  }
});

test('a constructor keeps what the counters charged it, and gives its CPU and time back to its caller', () => {
  const entry = 'CONSTRUCTOR_ENTRY|[1]|01p2|<init>()|Rule';
  const tx = caller(soqlTotal(2), entry, soqlTotal(2), soqlTotal(5), entry.replace('ENTRY', 'EXIT'));
  assert.deepEqual(used(tx), [
    ['Caller', 0, 2],
    ['Rule', 0, 3]
  ]);
  const made = tx.spans.find(span => span.isConstructor);
  assert.deepEqual([made?.label, tx.nodes[made!.node]!.name], [null, 'Rule']);

  const inPackage = read('EXECUTION_STARTED', NEXT, entry.replace('Rule', 'FSL.Engine'), soqlTotal(3, 'FSL'));
  assert.deepEqual(used(inPackage, 'soql', 1), [['FSL', 0, 3]]);

  const onlyCpu = read('EXECUTION_STARTED', NEXT, entry, block('(default)', { 'Maximum CPU time': 9 }));
  const visited = onlyCpu.spans.map(span => [onlyCpu.nodes[span.node]!.name, span.parent, span.children, span.self]);
  assert.deepEqual(visited, [
    [null, null, [1], 1e6],
    ['Next', 0, [], 2e6]
  ]);
  assert.equal(onlyCpu.spans[0]!.consumption[0]!.total.cpu, 9);
});
