import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildMap,
  buildSteps,
  cardDetails,
  findFindings,
  METRICS,
  readTransaction,
  type DetailKind,
  type Finding,
  type Transaction
} from '../src/executionMap/index.ts';
import {
  block,
  CALLER,
  CALLER_END,
  caller,
  FSL,
  kinds,
  labels,
  LEVELS,
  logged,
  logOf,
  MAX_SIZE,
  names,
  NEXT,
  NEXT_END,
  query,
  read,
  save,
  SELECT,
  soqlTotal,
  sumsOf,
  total,
  totals,
  used,
  VISIT,
  type Lines
} from './support/executionMapLogs.ts';

const READER = 'METHOD_ENTRY|[2]|01p2|Reader.read()';
const LIMITS = {
  'Number of SOQL queries': 2,
  'Number of query rows': 7,
  'Number of DML statements': 1,
  'Number of DML rows': 2
};

function cleanLog(soql = '2 out of 100', error: Lines = []): string {
  return logOf([
    [CALLER, READER, query(3), query(4), READER.replace('ENTRY', 'EXIT')],
    ['DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:2', 'DML_END|[7]'],
    block('(default)', LIMITS).replace('queries: 2 out of 50000', `queries: ${soql}`),
    error,
    CALLER_END
  ]);
}
const CLEAN = readTransaction(cleanLog());

function trigger(object: string, ...inside: Lines[]): Lines[] {
  const unit = `${object}Trigger on ${object} trigger event AfterUpdate|__sfdc_trigger/${object}Trigger`;
  return [`CODE_UNIT_STARTED|[EXTERNAL]|01q1|${unit}`, inside, `CODE_UNIT_FINISHED|${unit}`];
}

const RECURSION = read(
  ['EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Sales.save()'],
  save(
    'Order',
    trigger(
      'Order',
      save(
        'Account',
        trigger(
          'Account',
          query(),
          save(
            'Order',
            trigger('Order', save('Account', trigger('Account', query(), query(1, 'SELECT Id FROM Asset'))))
          )
        )
      )
    )
  ),
  ['CODE_UNIT_FINISHED|Sales.save()', 'EXECUTION_FINISHED']
);

function findingsOf<Kind extends Finding['kind']>(tx: Transaction, kind: Kind): Extract<Finding, { kind: Kind }>[] {
  return findFindings(tx).filter((finding): finding is Extract<Finding, { kind: Kind }> => finding.kind === kind);
}

test('what a transaction used goes to the component that was running', () => {
  assert.deepEqual(used(CLEAN), [['Reader', 2, 0]]);
  assert.deepEqual(sumsOf(CLEAN, 'rows'), [7, 0, 0]);
  assert.equal(CLEAN.accounts[0].limits.dmlRows.used, 2);
  assert.deepEqual([CLEAN.title, CLEAN.entry], ['Caller.run', 'apex']);
});

test('a class is part of the card of its caller until the map shows classes', () => {
  const cards = (level: 'entities' | 'classes') =>
    buildMap(CLEAN, level, 0).cards.map(card => [CLEAN.nodes[card.node]!.name, card.own.soql]);
  assert.deepEqual(cards('entities'), [
    ['Caller.run', 2],
    ['Order', 0]
  ]);
  assert.deepEqual(cards('classes'), [
    ['Caller.run', 0],
    ['Reader', 2],
    ['Order', 0]
  ]);
  const { cards: entities, edges } = buildMap(CLEAN, 'entities', 0);
  assert.deepEqual(
    edges.map(({ from, to, rows, operations }) => ({ from, to, rows, operations })),
    [{ from: entities[0]!.node, to: entities[1]!.node, rows: 2, operations: ['Insert'] }]
  );
});

test('each visit to a card says how much of its use no line states', () => {
  const flow = (soql: number, ...inside: Lines[]) => [
    ['FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEW_BEGIN|id|Renewal'],
    [inside, soqlTotal(soql)],
    ['FLOW_START_INTERVIEW_END|id|Renewal', 'FLOW_START_INTERVIEWS_END|1']
  ];
  const tx = caller(soqlTotal(0), flow(3), SELECT, soqlTotal(4), flow(6, SELECT));
  const { cards } = buildMap(tx, 'classes', 0);
  const { runs } = cards.find(({ node }) => tx.nodes[node]!.name === 'Renewal')!;
  assert.deepEqual(
    runs.map(({ own, inferred }) => [own.soql, inferred.soql]),
    [
      [3, 3],
      [2, 1]
    ]
  );
});

test('steps add up to what the transaction used', () => {
  const steps = buildSteps(CLEAN, 'rows', 0);
  assert.equal(steps[0]!.total, 7);
  assert.equal(
    steps.reduce((sum, step) => sum + step.own, 0),
    7
  );
});

test('each step starts where the use of the steps before it ends', () => {
  const tx = caller(SELECT, save('Case', SELECT, SELECT), save('Order', SELECT));
  assert.deepEqual(
    buildSteps(tx, 'soql', 0).map(({ node, from, own }) => [tx.nodes[node]!.name, from, own]),
    [
      ['Caller.run', 0, 0],
      ['Caller', 0, 1],
      ['Case', 1, 2],
      ['Order', 3, 1]
    ]
  );
});

test('a class that four components call is part of the card of each one', () => {
  const calls = (callers: number) =>
    caller(
      Array.from({ length: callers }, (_, i) => [
        `METHOD_ENTRY|[3]|01p3|Service${i}.run()`,
        [NEXT, SELECT, NEXT_END],
        `METHOD_EXIT|[3]|01p3|Service${i}.run()`
      ])
    );
  const hasCard = (tx: Transaction) =>
    buildMap(tx, 'classes', 0).cards.some(card => tx.nodes[card.node]!.name === 'Next');
  assert.deepEqual([hasCard(calls(3)), hasCard(calls(4))], [true, false]);
});

test('an object has the longest of its names', () => {
  const tx = caller(trigger('Job'), save('Job__c'));
  assert.deepEqual(kinds(tx, 'object'), ['Job__c']);
});

test('a standard object and a custom one with the same name are two objects', () => {
  const tx = caller(save('Account', trigger('Account')), save('Account__c', trigger('Account')), trigger('Account'));
  assert.deepEqual(kinds(tx, 'object'), ['Account', 'Account__c']);
  const objectsOfTriggers = tx.spans
    .filter(({ node }) => tx.nodes[node]!.kind === 'trigger')
    .map(({ parent }) => tx.nodes[tx.spans[parent!]!.node]!.name);
  assert.deepEqual(objectsOfTriggers, ['Account', 'Account__c', 'Account'], 'a trigger does not say the suffix');
});

test('a class that has a card on the map keeps all its visits there, whichever came first', () => {
  const utility = (inside: Lines) => [
    'METHOD_ENTRY|[3]|01p4|Utility.run()',
    inside,
    'METHOD_EXIT|[3]|01p4|Utility.run()'
  ];
  const direct = [NEXT, utility(SELECT), NEXT_END];
  const inTrigger = save('Job__c', trigger('Job', utility(SELECT)));
  const queries = (...visits: Lines[]) => {
    const tx = caller(visits);
    const { cards } = buildMap(tx, 'classes', 0);
    return Object.fromEntries(cards.map(({ node, own }) => [tx.nodes[node]!.name, own.soql]));
  };
  const expected = { 'Caller.run': 0, Next: 0, Utility: 2, Job__c: 0 };
  assert.deepEqual(queries(direct, inTrigger), expected);
  assert.deepEqual(queries(inTrigger, direct), expected);
});

test('an exit line that closes a method further out ends what is inside it', () => {
  const inner = 'METHOD_ENTRY|[3]|01p3|Reader.read()';
  assert.deepEqual(used(caller(NEXT.replace('[2]', '[x]'), inner, NEXT_END, SELECT)), [['Caller', 1, 0]]);
});

test('an arrow counts once what a recursion runs inside itself, and adds up what runs one after the other', () => {
  const arrows = (tx: Transaction) =>
    buildMap(tx, 'entities', 0).edges.map(({ from, to, count, total: all }) => [
      tx.nodes[from]!.name,
      tx.nodes[to]!.name,
      count,
      all.soql,
      all.dml
    ]);
  assert.deepEqual(arrows(RECURSION), [
    ['Sales.save', 'Order', 1, 3, 3],
    ['Order', 'Account', 2, 3, 2],
    ['Account', 'Order', 1, 2, 1]
  ]);
  assert.deepEqual(arrows(caller(save('Case', SELECT), save('Case', SELECT))), [['Caller.run', 'Case', 2, 2, 0]]);
});

test('a time counts once when a recursion runs inside it', () => {
  const triggers = RECURSION.details.flat().filter(detail => detail.kind === 'triggerEvent');
  assert.deepEqual(
    triggers.map(({ count, time }) => [count, time / 1e6]),
    [
      [2, 19],
      [2, 15]
    ]
  );
  const [enter, exit] = ['METHOD_ENTRY|[1]|01p2|Tree.walk()', 'METHOD_EXIT|[1]|01p2|Tree.walk()'] as const;
  const tx = caller(enter, exit, enter, enter, exit, exit);
  const walk = tx.details.flat().find(detail => detail.label === 'walk')!;
  assert.deepEqual([walk.count, walk.time / 1e6], [3, 4], '1 ms alone, then 3 ms with a run inside');
});

test('the details of a card are only of what ran in it', () => {
  const find = (...inside: Lines[]) => [
    'METHOD_ENTRY|[3]|01p4|Selector.find()',
    inside,
    'METHOD_EXIT|[3]|01p4|Selector.find()'
  ];
  const detailsIn = (tx: Transaction, name: string, kind: DetailKind) => {
    const map = buildMap(tx, 'entities', 0);
    const card = map.cards.find(({ node }) => tx.nodes[node]!.name === name)!;
    return cardDetails(tx, map, card)
      .filter(detail => detail.kind === kind)
      .map(({ node, count, rows, time }) => [tx.nodes[node]!.name, count, rows, time / 1e6]);
  };
  const shared = caller(find(query(2)), save('Account', trigger('Account', find(query(3), query(4)))));
  assert.deepEqual(detailsIn(shared, 'Caller.run', 'soql'), [['Selector', 1, 2, 1]]);
  assert.deepEqual(detailsIn(shared, 'Account', 'soql'), [['Selector', 2, 7, 2]]);

  // find() in the entry > the trigger > find() > the same trigger again > find()
  const again = (...inside: Lines[]) => save('Account', trigger('Account', inside));
  const nested = caller(find(again(find(again(find())))));
  const all = nested.details.flat().find(({ kind, label }) => kind === 'method' && label === 'find')!;
  assert.deepEqual(detailsIn(nested, 'Caller.run', 'method')[1], ['Selector', 1, 0, all.time / 1e6]);
  const [[, count, , time]] = detailsIn(nested, 'Account', 'method') as [[string, number, number, number]];
  assert.deepEqual([count, time], [2, all.time / 1e6 - 6], 'the last one is inside the other one of this card');
});

test('the details of a card have the package that each query counts toward', () => {
  const saves = ['Account', 'Case'].map(object => save(object, query()));
  const tx = read('EXECUTION_STARTED', saves, totals([1, 1], [1, 1]));
  const map = buildMap(tx, 'entities', 0);
  const counted = map.cards.map(card =>
    cardDetails(tx, map, card).flatMap(({ kind, packaged }) => (kind === 'soql' ? packaged : []))
  );
  assert.deepEqual(counted.flat(), [{ account: FSL, count: 1 }]);
});

test('a procedure that runs inside itself counts once what it launches', () => {
  const service = '|[1]|01p9|omnistudio.IntegrationProcedureService.runIntegrationService(String)';
  const run = (...inside: Lines[]) => [
    `METHOD_ENTRY${service}`,
    save('Case', trigger('Case', inside)),
    `METHOD_EXIT${service}`
  ];
  const found = (...steps: Lines[]) =>
    findingsOf(caller(...steps), 'repeatedProcedure').map(({ runs, soql }) => [runs, soql]);
  assert.deepEqual(found(run(SELECT), run(SELECT)), [[2, 2]]);
  assert.deepEqual(found(run(run(SELECT))), [[2, 1]]);
});

test('a procedure is silent for the time that no line explains', () => {
  const service = '|[1]|01p9|omnistudio.IntegrationProcedureService.runIntegrationService(String)';
  const silence = (ms: number, ...inside: [number, string][]) => {
    const steps: [number, string][] = [[0, `METHOD_ENTRY${service}`], ...inside, [ms, `METHOD_EXIT${service}`]];
    const lines = steps.map(([at, line]) => `16:00:00.1 (${1 + at * 1e6})|${line}`);
    return findingsOf(readTransaction(`${[LEVELS, ...lines].join('\n')}\n`), 'silentProcedure').map(
      ({ milliseconds }) => milliseconds
    );
  };
  const [begin, end] = query() as [string, string];
  assert.deepEqual(silence(703), [703]);
  assert.deepEqual(silence(703, [1, begin], [702, end]), []);
  assert.deepEqual(silence(1300, [100, begin], [800, end]), [600]);
  assert.deepEqual(silence(703, [1, 'SOSL_EXECUTE_BEGIN|[1]|FIND {x}'], [702, 'SOSL_EXECUTE_END|[1]|Rows:0']), []);
  assert.deepEqual(silence(703, [1, 'DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:1'], [702, 'DML_END|[7]']), []);
  const host = 'CALLOUT_REQUEST|[8]|System.HttpRequest[Endpoint=https://host/path, Method=GET]';
  assert.deepEqual(silence(703, [1, host], [702, 'CALLOUT_RESPONSE|[8]|OK']), []);
  const made = '|[3]|01p3|<init>()|Search';
  const search: [number, string][] = [
    [1, `CONSTRUCTOR_ENTRY${made}`],
    [2, 'SOSL_EXECUTE_BEGIN|[1]|FIND {x}'],
    [701, 'SOSL_EXECUTE_END|[1]|Rows:0'],
    [702, `CONSTRUCTOR_EXIT${made}`]
  ];
  assert.deepEqual(silence(703, ...search), [], 'the step of a constructor that used nothing is part of its caller');
});

test('queries with no line are of the account that most of them count toward', () => {
  const service = '|[1]|01p9|omnistudio.IntegrationProcedureService.runIntegrationService(String)';
  const found = (org: number, fsl: number) => {
    const ofBoth = [soqlTotal(org), soqlTotal(fsl, 'FSL')];
    const tx = caller(soqlTotal(0), soqlTotal(0, 'FSL'), `METHOD_ENTRY${service}`, ofBoth, `METHOD_EXIT${service}`);
    return findingsOf(tx, 'unloggedQueries').map(({ account, soql }) => [account, soql]);
  };
  assert.deepEqual(found(0, 4), [[FSL, 4]]);
  assert.deepEqual(found(5, 4), [[0, 5]]);
  assert.deepEqual(found(0, 0), []);
});

test('a limit that burst is the first finding', () => {
  const error = 'System.LimitException: Too many SOQL queries: 101';
  const tx = readTransaction(cleanLog('101 out of 100', `FATAL_ERROR|${error}`));
  const [first] = findFindings(tx);
  assert.ok(first?.kind === 'error');
  assert.deepEqual([first.text, first.severity, first.aftermath], [error, 'high', 'stopped']);
  assert.deepEqual(findingsOf(tx, 'limit'), [], 'the error says it already');
  assert.deepEqual(findFindings(CLEAN), []);
});

test('an error that goes up the stack is one', () => {
  const error = 'EXCEPTION_THROWN|[1]|System.X: x';
  const found = (between: number) => {
    const events = Array.from({ length: between }, () => 'HEAP_ALLOCATE|[1]|Bytes:8');
    return findingsOf(caller(error, events, error), 'error').map(({ count }) => count);
  };
  assert.deepEqual([found(0), found(28), found(29)], [[1], [1], [2]]);
});

test('what starts in the same instant as an error did not come after it', () => {
  const log = logOf([CALLER, 'FATAL_ERROR|System.X: x']).replace(/\(\d+\)/g, '(1000000)');
  assert.deepEqual(
    findingsOf(readTransaction(log), 'error').map(({ aftermath }) => aftermath),
    ['stopped']
  );
  const caught = caller('EXCEPTION_THROWN|[1]|System.X: x', save('Case', SELECT));
  assert.equal(findingsOf(caught, 'error')[0]!.aftermath, 'continued');
});

test('an error that code catches, logs and throws again did not let the execution go on', () => {
  const thrown = 'EXCEPTION_THROWN|[1]|System.X: x';
  const logger = ['METHOD_ENTRY|[3]|01p5|Logger.error()', 'METHOD_EXIT|[3]|01p5|Logger.error()'];
  const aftermath = (...steps: Lines[]) => findingsOf(caller(...steps), 'error').map(finding => finding.aftermath);
  assert.deepEqual(aftermath(thrown, logger, thrown, 'FATAL_ERROR|System.X: x'), ['stopped']);
  assert.deepEqual(aftermath(thrown, logger, thrown), ['unknown'], 'nothing ran after the last one');
  assert.deepEqual(aftermath(thrown, logger), ['continued']);
  const caught = save('Case', trigger('Case', thrown, 'FATAL_ERROR|System.X: x'));
  assert.deepEqual(aftermath(caught, logger), ['unknown'], 'the trigger stopped, and its caller went on');
});

test('an exception is one error while it goes up, and another one in each call that fails', () => {
  const text = 'System.X: x';
  const thrown = (line: number | string) => `EXCEPTION_THROWN|[${line}]|${text}`;
  const fatal = `FATAL_ERROR|${text}`;
  const call = (name: string, ...inside: Lines[]) => [
    `METHOD_ENTRY|[2]|01p5|${name}()`,
    inside,
    `METHOD_EXIT|[2]|01p5|${name}()`
  ];
  const errorsOf = (...steps: Lines[]) => {
    const tx = caller(...steps);
    const visits = new Set(tx.errors.map(({ span }) => span));
    return [tx.errors.length, visits.size, findingsOf(tx, 'error').map(({ count }) => count)];
  };
  const work = call('Worker.run', thrown(5));
  const logger = call('Logger.error');
  assert.deepEqual(errorsOf(work, work), [2, 2, [2]], 'each call fails on its own');
  const noExit = ['METHOD_ENTRY|[2]|01p5|Worker.run()', thrown(5)];
  assert.deepEqual(errorsOf(noExit, noExit)[0], 2, 'a call that fails can have no exit line');
  assert.deepEqual(errorsOf(work, logger, thrown(8), fatal, fatal), [1, 1, [1]], 'caught, logged and thrown again');
  assert.deepEqual(errorsOf(work, thrown('EXTERNAL'), thrown('EXTERNAL')), [1, 1, [1]], 'the platform says it again');
  assert.deepEqual(errorsOf(work, thrown(8), work, thrown(8)), [2, 2, [2]], 'two calls, each thrown again');
  assert.deepEqual(errorsOf(thrown(5), thrown(5), fatal), [1, 1, [1]], 'nothing tells two in one visit apart');
});

test('each record that a validation rule rejects is an error of that rule', () => {
  const rejects = (rule: string) => [`VALIDATION_RULE|03d1|${rule}`, 'VALIDATION_FAIL'];
  const validation = (object: string, ...rules: Lines[]) => [
    `CODE_UNIT_STARTED|[EXTERNAL]|Validation:${object}`,
    rules,
    `CODE_UNIT_FINISHED|Validation:${object}`
  ];
  const tx = caller(
    validation('Order', rejects('Has_Date'), rejects('Has_Owner'), rejects('Has_Owner')),
    validation('Case', rejects('Has_Owner'), 'VALIDATION_RULE|03d2|Has_Date', 'VALIDATION_PASS', 'VALIDATION_FAIL')
  );
  assert.equal(tx.errors.length, 5);
  assert.deepEqual(
    findingsOf(tx, 'error').map(({ node, rule, count }) => [tx.nodes[node]!.name, rule, count]),
    [
      ['Order', 'Has_Date', 1],
      ['Order', 'Has_Owner', 2],
      ['Case', 'Has_Owner', 1],
      ['Case', null, 1]
    ]
  );
});

test('a write with no line counts again only when the same automation runs again', () => {
  const unit = (text: string) => [`CODE_UNIT_STARTED|[EXTERNAL]|${text}`, `CODE_UNIT_FINISHED|${text}`];
  const ran = (object: string, event: string) => unit(`01q1|On${object} on ${object} trigger event ${event}`);
  const writes = (...steps: Lines[]) => {
    const tx = read('EXECUTION_STARTED', steps, 'EXECUTION_FINISHED');
    const { cards } = buildMap(tx, 'entities', 0);
    const ofOrder = cards.find(({ node }) => tx.nodes[node]!.name === 'Order')!.writes;
    const found = findingsOf(tx, 'repeatedWrite').filter(({ node }) => tx.nodes[node]!.name === 'Order');
    return [ofOrder, found.map(finding => finding.writes)];
  };
  const oneSave = [
    ran('Order', 'BeforeInsert'),
    ran('Account', 'AfterUpdate'),
    ran('Order', 'AfterInsert'),
    ran('Task', 'AfterInsert'),
    unit('Workflow:Order')
  ];
  assert.deepEqual(writes(oneSave), [1, []]);
  assert.deepEqual(writes(oneSave, oneSave, oneSave), [3, [3]]);
  assert.deepEqual(writes(oneSave, save('Order'), save('Order')), [3, [3]], 'a DML line is a write');
});

test('a finding points to the visit where it first happened', () => {
  const check = (inside: Lines = []) => [NEXT, inside, NEXT_END];
  const tx = caller(
    check(),
    save('Case', trigger('Case', check('EXCEPTION_THROWN|[1]|System.X: x'))),
    save(
      'Order',
      trigger(
        'Order',
        Array.from({ length: 5 }, () => check(SELECT))
      )
    )
  );
  const { cardOf } = buildMap(tx, 'entities', 0);
  const cardAt = (span: number) => tx.nodes[cardOf[span]!]!.name;
  assert.deepEqual(
    findingsOf(tx, 'error').map(({ span }) => cardAt(span)),
    ['Case']
  );
  assert.deepEqual(
    findingsOf(tx, 'repeatedQuery').map(({ span }) => cardAt(span)),
    ['Order']
  );
});

test('a limit block that states less does not lower what was used', () => {
  assert.equal(caller(soqlTotal(50), soqlTotal(10)).accounts[0].limits.soql.used, 50);
});

test('a limit is a finding from 60 percent on', () => {
  const found = (log: string) =>
    findingsOf(readTransaction(log), 'limit').map(({ account, metric, used: n, limit }) => [account, metric, n, limit]);
  for (const [soql, shown] of [
    [59, false],
    [60, true],
    [99, true],
    [100, true],
    [101, true]
  ] as const) {
    assert.deepEqual(found(cleanLog(`${soql} out of 100`)), shown ? [[0, 'soql', soql, 100]] : [], `${soql}`);
  }
  assert.deepEqual(found(VISIT), [[FSL, 'soql', 65, 100]]);
  const cpu = [block('FSL', { 'Maximum CPU time': 7 }), total('Maximum CPU time', 40_000)];
  assert.deepEqual(found(logOf([CALLER, cpu, CALLER_END])), [[0, 'cpu', 40_000, 50_000]], 'one limit, one finding');
  const passed = [block('FSL', { 'Maximum CPU time': 7 }), total('Maximum CPU time', 50_001)];
  const noMessage = logOf([CALLER, 'VALIDATION_FAIL', passed, CALLER_END]);
  assert.deepEqual(found(noMessage), [[0, 'cpu', 50_001, 50_000]], 'an error with no message says nothing of a limit');
});

test('a limit that was passed is a finding when no error says it', () => {
  const passed = [
    block('(default)', { 'Number of SOQL queries': 101, 'Maximum CPU time': 10_500 }),
    block('FSL', { 'Number of SOQL queries': 102 })
  ].map(text => text.replace(/(queries.*) 50000/, '$1 100').replace(/(CPU.*) 50000/, '$1 10000'));
  const found = (...errors: string[]) =>
    findingsOf(caller(passed, errors), 'limit').map(({ account, metric }) => [account, metric]);
  const [org, cpu, fsl] = [
    [0, 'soql'],
    [0, 'cpu'],
    [FSL, 'soql']
  ];
  const error = (text: string) => `FATAL_ERROR|System.LimitException: ${text}`;
  assert.deepEqual(found(), [org, cpu, fsl]);
  assert.deepEqual(found(error('Too many SOQL queries: 101')), [cpu, fsl]);
  assert.deepEqual(found(error('FSL:Too many SOQL queries: 101')), [org, cpu]);
  assert.deepEqual(found(error('Apex CPU time limit exceeded')), [org, fsl]);
  assert.deepEqual(found(error('Too many query rows: 50001')), [org, cpu, fsl], 'the error of another limit');
});

test('the counters of a flow state its limits', () => {
  const flow = (...counters: string[]) => [
    'EXECUTION_STARTED',
    ['FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_START_INTERVIEW_BEGIN|id|Renewal'],
    'FLOW_START_INTERVIEW_LIMIT_USAGE|SOQL queries: 0 out of 100',
    counters
  ];
  const element = 'FLOW_ELEMENT_LIMIT_USAGE|95 SOQL queries, total 95 out of 100';
  const end = ['FLOW_START_INTERVIEW_END|id|Renewal', 'FLOW_START_INTERVIEWS_END|1', 'EXECUTION_FINISHED'];
  const tx = read(flow(element), end);
  assert.deepEqual(tx.accounts[0].limits.soql, { used: 95, limit: 100 });
  assert.deepEqual(
    findingsOf(tx, 'limit').map(({ metric, used: n, limit }) => [metric, n, limit]),
    [['soql', 95, 100]]
  );
  const cut = readTransaction(logOf(flow('FLOW_ELEMENT_LIMIT_USAGE|1 DML statements, total 1 out of 15')).trimEnd());
  assert.deepEqual(cut.accounts[0].limits.dml, { used: 1, limit: null }, 'more digits can follow');
});

test('a figure with too many digits is not read', () => {
  const tooLong = '9'.repeat(310);
  const soql = (figures: string) => readTransaction(cleanLog(figures)).accounts[0].limits.soql;
  assert.deepEqual(soql(`${tooLong} out of 100`), { used: 0, limit: null }, 'as in a block that does not name SOQL');
  assert.deepEqual(soql(`2 out of ${tooLong}`), { used: 2, limit: null });
});

test('a count of rows has all its digits', () => {
  assert.equal(caller(query(2 ** 32 + 1)).accounts[0].limits.rows.used, 2 ** 32 + 1);
});

test('a name that is only the namespace is the name of the class', () => {
  const tx = caller(
    'ENTERING_MANAGED_PKG|FSL',
    'METHOD_ENTRY|[2]|01p2|FSL.Engine.release(Id)',
    'CONSTRUCTOR_ENTRY|[3]|01p3|<init>()|FSL',
    SELECT,
    'CONSTRUCTOR_EXIT|[3]|01p3|<init>()|FSL',
    'METHOD_EXIT|[2]|01p2|FSL.Engine.release(Id)'
  );
  assert.deepEqual(kinds(tx, 'apex'), ['Caller', 'FSL.Engine', 'FSL']);
});

test('a page and a method that the browser calls have their names', () => {
  const opened = (unit: string) => {
    const tx = read(['EXECUTION_STARTED', `CODE_UNIT_STARTED|[EXTERNAL]|${unit}`, SELECT, 'EXECUTION_FINISHED']);
    const { kind, name } = tx.nodes[1]!;
    return [tx.title, tx.entry, kind, name, tx.spans[1]!.label];
  };
  for (const [unit, ...expected] of [
    ['apex://OrderController/ACTION$save', 'OrderController.save', 'apex', 'apex', 'OrderController', 'save'],
    ['apex://FSL.GanttCtrl/ACTION$load', 'FSL.GanttCtrl.load', 'apex', 'apex', 'FSL.GanttCtrl', 'load'],
    ['0661|VF: /apex/OrderPage', 'OrderPage', 'page', 'page', 'OrderPage', null],
    ['0661|VF: /apex/FSL__Gantt?id=1', 'FSL__Gantt', 'page', 'page', 'FSL__Gantt', null],
    ['01p1|OrderController invoke(save)', 'OrderController.save', 'apex', 'apex', 'OrderController', 'save'],
    ['01p1|OrderController <init>', 'OrderController', 'apex', 'apex', 'OrderController', null],
    ['01p1|Caller.run()', 'Caller.run', 'apex', 'apex', 'Caller', 'run'],
    ['Something else', 'Something else', 'apex', 'platform', 'Something else', null]
  ] as const) {
    assert.deepEqual(opened(unit), expected, unit);
  }
  const wrapped = read('EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|EventService:Sent__e', trigger('Sent__e'));
  assert.equal(wrapped.title, 'Sent__eTrigger', 'a unit that the engine knows names the transaction');
});

test('a page and its controller are two components, and the class keeps the methods that it runs', () => {
  const tx = read(
    ['EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|0661|VF: /apex/OrderPage', SELECT],
    ['CODE_UNIT_STARTED|[EXTERNAL]|apex://OrderController/ACTION$save', SELECT],
    ['METHOD_ENTRY|[1]|01p1|OrderController.save()', SELECT, 'METHOD_EXIT|[1]|01p1|OrderController.save()']
  );
  assert.deepEqual(used(tx), [
    ['OrderPage', 1, 0],
    ['OrderController', 2, 0]
  ]);
});

test('a job of an inner class does not split the class around it', () => {
  const run = (method: string, ...inside: Lines[]) => [
    `METHOD_ENTRY|[2]|01p1|${method}`,
    inside,
    `METHOD_EXIT|[2]|01p1|${method}`
  ];
  const tx = read(
    ['EXECUTION_STARTED', 'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Outer.Inner'],
    run('Outer.Inner.execute(System.QueueableContext)', run('Outer.load()', SELECT), run('Outer.store()', SELECT)),
    ['CODE_UNIT_FINISHED|Outer.Inner', 'EXECUTION_FINISHED']
  );
  assert.deepEqual(kinds(tx, 'apex'), ['Outer.Inner', 'Outer']);
  assert.deepEqual(used(tx), [['Outer', 2, 0]]);
});

test('a class whose name is one letter longer than a package is not of the package', () => {
  const tx = caller(
    'ENTERING_MANAGED_PKG|FSL',
    'CONSTRUCTOR_ENTRY|[3]|01p3|<init>()|FSLs',
    'ENTERING_MANAGED_PKG|',
    SELECT,
    'CONSTRUCTOR_EXIT|[3]|01p3|<init>()|FSLs'
  );
  assert.deepEqual(kinds(tx, 'package'), ['FSL', 'default']);
});

test('a second log ends the reading only with a short version', () => {
  const earlier = cleanLog();
  const later = earlier.replaceAll('16:00:00.1', '16:00:05.1');
  const events = (version: string) =>
    readTransaction(`${later}${version} APEX_CODE,FINEST;APEX_PROFILING,FINEST\n\n${earlier}`).events;
  assert.equal(events('68.0'), CLEAN.events);
  assert.equal(events('1000.0'), 2 * CLEAN.events);
});

test('a warning inside the namespace is left out before it is read', () => {
  const log = cleanLog('5 out of 100').replace('(default)', '(def******* CLOSE TO LIMITault)');
  assert.equal(readTransaction(log).accounts[0].reconciliation.soql.inferred, 3);
});

test('times add up as doubles', () => {
  const longest = Number.MAX_SAFE_INTEGER;
  const timed = (end: number) =>
    query()
      .map((line, i) => `16:00:00.1 (${i && end})|${line}\n`)
      .join('');
  const time = (log: string) => readTransaction(`16:00:00.1 (1)|EXECUTION_STARTED\n${log}`).details[0]![0]!.time;
  assert.equal(time(timed(longest) + timed(2) + timed(2)), 9007199254740994);
  assert.equal(time(timed(longest).repeat(1025)), 9232379236109515000);
});

test('a count uses one row, whatever it counted', () => {
  const counts = [
    query(37, 'SELECT COUNT() FROM Account'),
    query(0, 'select  count( ) from Case'),
    query(2, 'SELECT Status, COUNT(Id) n FROM Case GROUP BY Status')
  ];
  const tx = caller(counts, block('(default)', { 'Number of SOQL queries': 3, 'Number of query rows': 4 }));
  assert.deepEqual(sumsOf(tx, 'rows'), [4, 0, 0]);
  const shown = tx.details.flat().filter(detail => detail.kind === 'soql');
  const note = { kind: 'countsOneRow' };
  assert.deepEqual(
    shown.map(detail => [detail.rows, detail.note]),
    [
      [37, note],
      [0, note],
      [2, null]
    ],
    'the details still have what each query answered'
  );
  const rows = (...steps: Lines[]) => logged(caller(...steps))[1];
  assert.equal(rows(query(9, 'SELECT COUNT() FROM Account')[0]!), 0, 'it did not end');
  assert.equal(rows(query(9, 'SELECT COUNT() FROM Config__mdt')), 0);
});

test('only what a query reads outside quotes says whether it counts', () => {
  for (const [text, soql] of [
    ["SELECT Id FROM Account WHERE Name = 'FROM Rule__mdt'", 1],
    ["SELECT Id FROM Account WHERE Name = 'it\\'s FROM Rule__mdt'", 1],
    ["SELECT Id FROM Account WHERE Name = 'a' OR Name = 'FROM Rule__mdt'", 1],
    ["SELECT Id, '' FROM Rule__mdt", 0],
    ["SELECT Id FROM Rule__mdt WHERE Label = 'FROM Account'", 0],
    ["SELECT Id FROM Rule__mdt WHERE Label = '\\\\' OR Label = 'FROM Account'", 0]
  ] as const) {
    const tx = caller(query(2, text));
    assert.deepEqual(logged(tx).slice(0, 2), [soql, 2 * soql], text);
    const { note } = tx.details.flat().find(detail => detail.kind === 'soql')!;
    assert.deepEqual(note, soql ? null : { kind: 'uncounted' }, text);
  }
});

test('a | is part of a text that the log does not limit', () => {
  const soql = (name: string) => `SELECT Id FROM Account WHERE Name = '${name}' LIMIT 5`;
  const search = "FIND 'a|b' IN ALL FIELDS RETURNING Account(Id)";
  const tx = caller(
    query(1, soql('a|b')),
    query(1, soql('a|c')),
    [`SOSL_EXECUTE_BEGIN|[5]|${search}`, 'SOSL_EXECUTE_END|[5]|Rows:1'],
    'EXCEPTION_THROWN|[6]|System.DmlException: pick A|B',
    'FATAL_ERROR|System.DmlException: pick C|D'
  );
  assert.deepEqual(
    labels(tx).filter(label => /SELECT|FIND/.test(label ?? '')),
    [soql('a|b'), soql('a|c'), `SOSL: ${search}`]
  );
  assert.deepEqual(
    tx.errors.map(({ text }) => text),
    ['System.DmlException: pick A|B', 'System.DmlException: pick C|D']
  );
});

test('a | is part of the label of a flow', () => {
  const tx = caller(
    'FLOW_START_INTERVIEWS_BEGIN|1',
    'FLOW_START_INTERVIEW_BEGIN|id|Order | After Save',
    'FLOW_SUBFLOW_DETAIL|id|Order | Notify : all|300000000000001|301000000000001',
    'FLOW_START_INTERVIEW_END|id|Order | After Save',
    'FLOW_START_INTERVIEWS_END|1'
  );
  assert.deepEqual(kinds(tx, 'flow'), ['Order | After Save']);
  assert.ok(labels(tx).includes('Order | Notify : all'));
});

test('a query is read past its first line', () => {
  const tx = caller(
    query(61, 'SELECT\n  COUNT()\nFROM Account'),
    query(2, 'SELECT Id\nFROM Case'),
    query(4, 'SELECT Id\nFROM Rule__mdt')
  );
  assert.deepEqual(logged(tx).slice(0, 2), [2, 3]);
  const shown = tx.details.flat().filter(detail => detail.kind === 'soql');
  assert.deepEqual(
    shown.map(detail => detail.label),
    ['SELECT COUNT() FROM Account', 'SELECT Id FROM Case', 'SELECT Id FROM Rule__mdt']
  );
});

test('a DML without its operation shows the object', () => {
  const tx = caller('DML_BEGIN|[7]|Op:|Type:Order|Rows:1', 'DML_END|[7]');
  assert.deepEqual(logged(tx), [0, 0, 1, 1, 0]);
  const shown = tx.details.flat().filter(({ kind }) => kind === 'dml' || kind === 'received');
  assert.deepEqual(
    shown.map(({ kind, label }) => [kind, label]),
    [
      ['dml', 'Order'],
      ['received', null]
    ]
  );
});

test('a callout that is only prepared counts nothing', () => {
  const tx = caller('CALLOUT_REQUEST_PREPARE|[6]|https://a.example/path');
  assert.deepEqual([logged(tx), tx.truncated], [[0, 0, 0, 0, 0], false]);
});

function repeated(text: string, values: readonly string[]): boolean[] {
  const queries = values.map(value => query(1, text.replaceAll('{}', value)));
  return findingsOf(caller(queries), 'repeatedQuery').map(({ count, valuesVary }) => {
    assert.equal(count, values.length);
    return valuesVary;
  });
}

test('queries that differ only in their values are one repeated query', () => {
  const text = 'SELECT Id, Field1__c FROM Contact WHERE ';
  const where = [
    "LastName = 'D\\'Avila' AND CreatedDate > 2026-01-05T10:00:00Z AND AccountId IN ('001A') LIMIT 10",
    "LastName = 'Souza' AND CreatedDate > 2026-02-10T08:30:00-03:00 AND AccountId IN ('001B', '001C') LIMIT 20",
    "LastName = 'Lima, Filho' AND CreatedDate > 2026-03-15 AND AccountId IN ('001D','001E','001F') LIMIT 30",
    "LastName = '' AND CreatedDate > 2026-04-20 AND AccountId IN ('001G') LIMIT 40",
    "LastName = 'Reis (SP)' AND CreatedDate > 2026-05-25 AND AccountId IN ('001H') LIMIT 50"
  ];
  const tx = caller(
    where.map(each => query(1, text + each)),
    soqlTotal(5)
  );
  const node = names(tx).indexOf('Caller');
  const expected = {
    kind: 'repeatedQuery',
    severity: 'mid',
    node,
    span: tx.spans.findIndex(span => span.node === node),
    query: text + where[0],
    count: 5,
    valuesVary: true,
    shares: [{ account: 0, count: 5, used: 5 }],
    account: 0
  };
  assert.deepEqual(findFindings(tx), [expected]);

  const five = Array<string>(5).fill('');
  assert.deepEqual(repeated('SELECT Id FROM Account WHERE Id = :tmpVar1', five), [false]);
  assert.deepEqual(repeated('SELECT Id FROM Account', five.slice(1)), []);
  assert.deepEqual(repeated('SELECT COUNT() FROM Account', five), [false]);
  assert.deepEqual(repeated('SELECT COUNT() FROM Config__mdt', five), []);
  const often = caller(Array.from({ length: 20 }, () => SELECT));
  assert.equal(findingsOf(often, 'repeatedQuery')[0]!.severity, 'high');
});

test('only the spaces outside the quotes of a query are layout', () => {
  const queriesOf = (...queries: string[]) => {
    const tx = caller(queries.map(text => query(1, text)));
    const ran = tx.details.flat().filter(({ kind }) => kind === 'soql');
    return [ran.map(({ label, count }) => [label, count]), findingsOf(tx, 'repeatedQuery').map(of => of.valuesVary)];
  };
  const named = (value: string) => `SELECT Id FROM Account WHERE Name = '${value}' LIMIT 1`;
  const values = ['a b', 'a  b', 'a\tb', "it\\'s  b", "it\\'s b"];
  assert.deepEqual(queriesOf(...values.map(named)), [values.map(value => [named(value), 1]), [true]]);
  const laidOut = "SELECT Id\n  FROM Account\n  WHERE Name = 'a  b'\tLIMIT 1";
  assert.deepEqual(queriesOf(laidOut, ...Array<string>(4).fill(named('a  b'))), [[[named('a  b'), 5]], [false]]);

  const left = 'SELECT Id FROM Account WHERE Name = ';
  const cut = readTransaction(logOf([CALLER, `SOQL_EXECUTE_BEGIN|[1]|Aggregations:0|${left}\n 'a  b`]).trimEnd());
  assert.ok(cut.details.flat().some(({ label }) => label === `${left}'a  b`));
});

test('only a value is left out when two queries are compared', () => {
  const amount = 'SELECT Id FROM Opportunity WHERE Amount ';
  const numbered = (prefix: string) => [1, 2, 3, 4, 5].map(i => prefix + i);
  for (const [text, values] of [
    [`${amount}IN ({})`, ['1', '1,2', '1, 2', '1 , 2', 'USD1 , USD2 , USD3']],
    [`${amount}> {}`, ['5', '-5', '+5', '-5.5', '7']],
    ['SELECT Id FROM Account WHERE Name LIKE{}', ["'Ana%'", "'Bia%'", "'C1%'", "''", "'D 2'"]],
    [
      'SELECT Id FROM Account WHERE CreatedDate > {}',
      [
        '2026-01-05',
        '2026-01-05T10:00:00Z',
        '2026-01-05T10:00:00.000Z',
        '2026-01-05T10:00:00-03:00',
        '2026-01-05T10:00:00+03:00'
      ]
    ]
  ] as const) {
    assert.deepEqual(repeated(text, values), [true], text);
  }
  for (const [text, values] of [
    ['SELECT {}__c FROM Account', numbered('Field')],
    ['SELECT {}__c FROM Account', numbered('CEP')],
    ['SELECT Id FROM Account WHERE Id = :{}', numbered('id')],
    ['SELECT Id FROM Account WHERE Id = :{}', ['TMP1', 'KEY2', 'TMP3', 'KEY4', 'TMP5']],
    [`${amount}= {}`, ['ABC', 'DEF', 'GHI', 'JKL', 'MNO']],
    [`${amount}= {}`, numbered('AB')],
    [`${amount}= {}`, numbered('USDX')],
    [`${amount}= {}`, ['USD1x', 'USD2x', 'USD3x', 'USD4x', 'USD5x']],
    [`${amount}= {}`, ['USD100-50', 'USD200+60', 'USD300-70', 'USD400+80', 'USD500-90']]
  ] as const) {
    assert.deepEqual(repeated(text, values), [], `${text}, ${values.join(' ')}`);
  }
});

test('a name that looks like money is not a value', () => {
  for (const text of [
    'SELECT Id FROM Account WHERE Id = :{}',
    'SELECT Id FROM Account WHERE Id=: {}',
    'SELECT Id FROM Account WHERE Id IN :{}',
    'SELECT Id FROM Account WHERE Id IN (:{}, :Id)',
    'SELECT Id FROM Account LIMIT :{}',
    'SELECT {} FROM Account',
    'SELECT Id, {} FROM Account',
    'SELECT COUNT({}) FROM Account',
    'SELECT MAIN({}) FROM Account',
    'SELECT COUNT(Id) FROM Account GROUP BY ROLLUP(Name, {})',
    'SELECT Id FROM Account WHERE {} = 1',
    'SELECT Id FROM Account WHERE ({} = 1 OR Id = null)',
    'SELECT Id FROM {}',
    'SELECT SUM(Amount) {} FROM Opportunity',
    'SELECT Name FROM Opportunity GROUP BY {}',
    "SELECT Name FROM Opportunity WHERE Id IN ('a') GROUP BY Name, {}",
    "SELECT Name FROM Opportunity WHERE Name = 'x IN (y' GROUP BY Name, {}",
    'SELECT Name FROM Opportunity GROUP BY Name HAVING {} > 10',
    'SELECT Name FROM Opportunity GROUP BY Name HAVING MAX({}) > 10',
    'SELECT Name FROM Opportunity ORDER BY {} DESC',
    'SELECT Id, (SELECT {} FROM Contacts) FROM Account',
    "SELECT Id, (SELECT Id FROM Contacts WHERE Name IN ('a')), {} FROM Account",
    'SELECT Id FROM Account WHERE Id IN (SELECT {} FROM Contact)',
    'SELECT Id FROM Account WHERE Id IN (SELECT Id, {} FROM Contact)',
    'SELECT Id FROM Account WHERE Id IN (SELECT Id FROM {})'
  ]) {
    assert.deepEqual(repeated(text, ['VAR1', 'VAR2', 'VAR3', 'VAR4', 'VAR5']), [], text);
  }
});

test('money is a value after a comparison and in a list', () => {
  for (const text of [
    'SELECT Id FROM Opportunity WHERE Amount = {}',
    'SELECT Id FROM Opportunity WHERE Amount>={} LIMIT 1',
    'SELECT Id FROM Opportunity WHERE (Amount <> {}) AND Id != null',
    'SELECT Id FROM Opportunity WHERE Amount<{}',
    'SELECT Name FROM Opportunity GROUP BY Name HAVING SUM(Amount) > {}',
    'SELECT Id FROM Opportunity WHERE Amount IN ({}, USD9)',
    'SELECT Id FROM Opportunity WHERE Amount IN({},USD9)',
    'SELECT Id FROM Opportunity WHERE Amount not in ( USD9 , {} )',
    'SELECT Id FROM Opportunity WHERE Amount IN (:low, {}, :high, {})',
    'SELECT Id FROM Opportunity WHERE (Amount IN ({}))',
    "SELECT Id, (SELECT Id FROM Items WHERE A IN ('a')) FROM Opportunity WHERE (Id = null OR (Amount IN (USD9, {})))"
  ]) {
    assert.deepEqual(repeated(text, ['USD100', 'USD200', 'USD300', 'EUR400', 'EUR5']), [true], text);
    assert.deepEqual(repeated(text, ['USD1.10', 'USD2.10', 'USD3.20', 'EUR4.00', 'EUR5']), [true], text);
  }
});

test('a repeated query says how many count toward each account', () => {
  for (const valuesVary of [false, true]) {
    const saves = [1, 2, 3, 4, 5].map(i =>
      save('Case', query(1, `SELECT Id FROM Case WHERE Name = '${valuesVary ? i : 1}'`))
    );
    const [found] = findingsOf(read('EXECUTION_STARTED', saves, totals([1, 1], [4, 4])), 'repeatedQuery');
    const shares = [
      { account: 0, count: 1, used: 1 },
      { account: FSL, count: 4, used: 4 }
    ];
    assert.deepEqual([found?.shares, found?.account, found?.valuesVary], [shares, FSL, valuesVary]);
  }
});

test('a repeated query that two accounts share alike is of the package', () => {
  const tx = read(
    'EXECUTION_STARTED',
    Array.from({ length: 6 }, () => save('Case', query())),
    totals([3, 3], [3, 3])
  );
  const [found] = findingsOf(tx, 'repeatedQuery');
  assert.deepEqual([found?.shares.map(({ count }) => count), found?.account], [[3, 3], FSL]);
});

test('the first line states the levels', () => {
  const levels = (firstLine: string) =>
    readTransaction(logOf([]).replace(LEVELS, firstLine) + logOf(SELECT).slice(LEVELS.length + 1)).levels;
  assert.deepEqual(CLEAN.levels, { APEX_CODE: 'FINE', DB: 'INFO' });
  assert.deepEqual(levels('68.0 APEX_CODE,FINEST;APEX_PROFILING,NONE\r'), {
    APEX_CODE: 'FINEST',
    APEX_PROFILING: 'NONE'
  });
  assert.deepEqual(levels(`68.0 APEX_CODE,FINEST;DB,IN${MAX_SIZE}`), { APEX_CODE: 'FINEST' }, 'a level may be cut');
  const withoutFirstLine = logOf(SELECT).slice(LEVELS.length + 1);
  assert.deepEqual(readTransaction(withoutFirstLine).levels, {});
});

test('the first line that names a user says who ran the transaction', () => {
  const user = (id: string) => `USER_INFO|[EXTERNAL]|${id}|someone@example.com|(GMT) Greenwich Mean Time|GMTZ`;
  assert.equal(CLEAN.userId, null);
  assert.equal(read(user('005A'), CALLER, CALLER_END).userId, '005A');
  assert.equal(read(user('005A'), user('005B'), CALLER).userId, '005A');
  assert.equal(
    readTransaction(`${logOf('EXECUTION_STARTED')}16:00:00.2 (2000000)|USER_INFO|[EXTERNAL]|005A`).userId,
    null
  );
});

test('text that is no log is refused', () => {
  for (const text of ['', 'hello\nworld', '{ "name": "@alv/core" }', `${LEVELS}\n`]) {
    assert.throws(() => readTransaction(text), /no event/, JSON.stringify(text));
  }
  assert.throws(() => read('DML_BEGIN|[7]|Op:Insert|Order|Rows:1'), 'a whole DML line names its object');
});

test('a big log is read whole', () => {
  const turn = [
    ['METHOD_ENTRY|[5]|01p2|Order.save()', 'EXCEPTION_THROWN|[9]|System.X: x'],
    ['METHOD_ENTRY|[7]|01p3|Log.add()', 'METHOD_EXIT|[7]|01p3|Log.add()']
  ];
  const calls = (count: number) => Array.from({ length: count }, () => [NEXT, NEXT_END]);
  const cpu = total('Maximum CPU time', 900);
  for (const [name, steps, spans] of [
    ['a long loop', [calls(40_000), cpu], 40_001],
    ['a loop with many totals', Array.from({ length: 80 }, () => [calls(100), cpu]), 8001],
    ['methods that throw and never end', Array.from({ length: 16_000 }, () => turn), 16_002]
  ] as const) {
    const tx = read('EXECUTION_STARTED', steps, 'EXECUTION_FINISHED');
    assert.deepEqual([tx.spans.length, tx.truncated], [spans, false], name);
  }
  const words = Array.from({ length: 8000 }, (_, i) => `USD${i + 1000}`).join(', ');
  for (const text of [`SELECT Id FROM Account WHERE A IN (${words})`, `SELECT ${'.'.repeat(9000)} FROM Account`]) {
    const tx = caller(query(1, text));
    assert.deepEqual([findFindings(tx), labels(tx).at(-1)], [[], text]);
  }
});

test('calls nested deeper than the stack of the engine are read and drawn', () => {
  const depth = 20_000;
  const method = (way: string, i: number) => `METHOD_${way}|[1]|01p1|C${i % 50}.run()`;
  const tx = read(
    'EXECUTION_STARTED',
    Array.from({ length: depth }, (_, i) => method('ENTRY', i)),
    SELECT,
    Array.from({ length: depth }, (_, i) => method('EXIT', depth - 1 - i)),
    'EXECUTION_FINISHED'
  );
  assert.equal(tx.spans.at(-1)!.depth, depth);
  assert.equal(buildSteps(tx, 'soql', 0)[0]!.total, 1);
  const soql = buildMap(tx, 'classes', 0).cards.reduce((sum, card) => sum + card.own.soql, 0);
  assert.equal(soql, 1);
  assert.ok(METRICS.every(metric => tx.accounts[0].reconciliation[metric].over === 0));
});
