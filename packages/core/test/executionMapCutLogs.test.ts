import assert from 'node:assert/strict';
import test from 'node:test';

import { readTransaction, type Transaction } from '../src/executionMap/index.ts';
import {
  block,
  CALLER,
  CALLER_END,
  CALLOUT,
  caller,
  endingIn,
  INSERT,
  kinds,
  labels,
  logged,
  logOf,
  MAX_SIZE,
  names,
  NEXT,
  NEXT_END,
  onWindows,
  read,
  SELECT,
  SKIPPED,
  soqlTotal
} from './support/executionMapLogs.ts';

const NOTHING = [0, 0, 0, 0, 0];
const ONE_SOQL = [1, 0, 0, 0, 0];
const ONE_DML = [0, 0, 1, 0, 0];
const ONE_CALLOUT = [0, 0, 0, 0, 1];
const QUERY = 'SOQL_EXECUTE_BEGIN|[5]|Aggregations:0|';

function* cutLogs(log: string): Generator<[string, Transaction]> {
  for (const text of [log, log + MAX_SIZE, onWindows(log), onWindows(log) + MAX_SIZE]) {
    yield [text, readTransaction(text)];
  }
}

test('a cut line states only what can be read whole', () => {
  const request = (address: string) => `CALLOUT_REQUEST|[6]|System.HttpRequest[Endpoint=${address}`;
  const end = '16:00:00.5 (5000000)|SOQL_EXECUTE_END|[5]|Rows:1';
  const cases: [string, number[], string?][] = [
    ['DML_BEG', NOTHING],
    ['DML_BEGIN', ONE_DML], // no other name starts with it
    ['DML_BEGIN|', ONE_DML],
    ['DML_BEGIN|[7]|Op:Ins', ONE_DML],
    ['DML_BEGIN|[7]|Op:Insert|Type:Ord', ONE_DML],
    ['DML_BEGIN|[7]|Op:Insert|Type:Order|', ONE_DML, 'Order'],
    ['DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:1', ONE_DML, 'Order'],
    ['SOQL_EXECUTE_BEGIN', NOTHING],
    ['SOQL_EXECUTE_BEGIN|[5]|Aggr', NOTHING],
    [`${QUERY}SELECT Id`, NOTHING],
    [`${QUERY}SELECT COUNT(`, NOTHING],
    [`${QUERY}SELECT Id FROM Config__m`, NOTHING], // a query on custom metadata counts toward no limit
    [`${QUERY}SELECT Id, (SELECT Id FROM Contacts) FROM Config__m`, NOTHING],
    [`${QUERY}SELECT Id\nFROM Config__m`, NOTHING],
    [`${QUERY}SELECT Id FROM Config__mdt WHERE`, NOTHING],
    [`${QUERY}SELECT Id FROM Account `, ONE_SOQL],
    [`${QUERY}SELECT Id\nFROM Account\nWHERE Na`, ONE_SOQL],
    [`${QUERY}SELECT Id, (SELECT Id FROM Contacts) FROM Account WHERE`, ONE_SOQL],
    [`${QUERY}SELECT Id, (SELECT Id FROM Contacts WHERE Name LIKE '%(%') FROM Account WHERE Na`, ONE_SOQL],
    [`${QUERY}SELECT Id, (SELECT Id FROM Contacts WHERE Name = 'it\\'s ) FROM b') FROM Config__m`, NOTHING],
    [`${QUERY}SELECT Id, (SELECT Id FROM Contacts WHERE (a = 1 OR (b = 2))) FROM Config__m`, NOTHING],
    [`${QUERY}SELECT Id FROM Account\n${end}`, ONE_SOQL],
    [`${QUERY}SELECT COUNT() FROM Account\n${end}`, [1, 1, 0, 0, 0]], // one row, whatever it counted
    ['CALLOUT_REQUEST', NOTHING], // or CALLOUT_REQUEST_PREPARE
    ['CALLOUT_REQUEST|[6]|Sys', ONE_CALLOUT],
    [request('https://a.exam'), ONE_CALLOUT],
    [request('callout:Cred/x?to=https://b.example/'), ONE_CALLOUT],
    [request('https://a.example/pa'), ONE_CALLOUT, 'a.example'],
    [request('https://a.example/path, Met'), ONE_CALLOUT, 'a.example']
  ];
  for (const [line, expected, component] of cases) {
    for (const [log, tx] of cutLogs(endingIn(line))) {
      assert.ok(tx.truncated, log);
      assert.deepEqual(logged(tx), expected, log);
      assert.deepEqual(names(tx), ['Caller.run', 'Caller', ...(component ? [component] : [])], log);
      assert.ok(!labels(tx).some(label => label?.includes('***')), log);
    }
  }
});

test('a limit that may not be whole is not shown', () => {
  const head = 'LIMIT_USAGE_FOR_NS|(default)|\n  Number of SOQL queries: ';
  for (const [figures, limit] of [
    ['12 out of 10', null],
    ['12 out of 100', null],
    ['12/10', null],
    ['12 out of 100 ', 100],
    ['12 out of 100 ******* CLOSE TO', 100],
    ['12 out of 100\n', 100],
    ['12 out of 100\n  Number of query rows: 3 out of 5', 100]
  ] as const) {
    for (const [log, tx] of cutLogs(endingIn(head + figures))) {
      assert.ok(tx.truncated, log);
      assert.deepEqual(tx.accounts[0].limits.soql, { used: 12, limit }, log);
      assert.equal(tx.accounts[0].limits.rows.limit, null, log);
    }
  }
  const statedBefore = caller(soqlTotal(10), `${head}12 out of 5${MAX_SIZE}`);
  assert.deepEqual(statedBefore.accounts[0].limits.soql, { used: 12, limit: 50_000 });
  const withoutName = caller(soqlTotal(7), `LIMIT_USAGE_FOR_NS|(defau${MAX_SIZE}`);
  assert.deepEqual(withoutName.accounts[0].limits.soql, { used: 7, limit: 50_000 });

  const whole = readTransaction(logOf(['EXECUTION_STARTED', 'EXECUTION_FINISHED', `${head}12 out of 100`]).trimEnd());
  assert.equal(whole.truncated, false, 'nothing is open, so the log can end there');
  assert.equal(whole.accounts[0].limits.soql.limit, 100);
});

test('a limit block that was cut says nothing of the limits after the cut', () => {
  const figures = { 'Number of SOQL queries': 3, 'Number of DML statements': 2, 'Number of DML rows': 6 };
  const begin = block('(default)', { 'Number of SOQL queries': 4 }).trimEnd();
  const isRight = (tx: Transaction, log: string) => {
    const { soql, dml, dmlRows } = tx.accounts[0].limits;
    assert.deepEqual([soql.used, dml, dmlRows], [4, { used: 3, limit: 50_000 }, { used: 9, limit: 50_000 }], log);
    assert.equal(tx.accounts[0].reconciliation.dmlRows.over, 0, log);
  };
  const before = [CALLER, block('(default)', figures), INSERT, begin];
  for (const [log, tx] of cutLogs(logOf([before, '  Number of DML sta']).slice(0, -1))) {
    isRight(tx, log);
  }
  const skipped = logOf([before, SKIPPED, '  Number of DML rows: 1 out of 50000', NEXT, NEXT_END, CALLER_END]);
  isRight(readTransaction(skipped), skipped);
});

test('a name that may not be whole is not shown', () => {
  const flow = 'FLOW_START_INTERVIEWS_BEGIN|1\nFLOW_START_INTERVIEW_BEGIN|id';
  const unit = 'CODE_UNIT_STARTED|[EXTERNAL]';
  const cases: [string, (string | null)[], string[]][] = [
    ['METHOD_ENTRY|[2]|01p2', [], []],
    ['METHOD_ENTRY|[2]|01p2|Rea', [], []],
    ['METHOD_ENTRY|[2]|01p2|Reader.r', ['Reader'], []],
    ['METHOD_ENTRY|[2]|01p2|Reader.read(', ['Reader'], ['read']],
    ['METHOD_ENTRY|[2]|01p2|Reader.read(List<A.B', ['Reader'], ['read']],
    ['ENTERING_MANAGED_PKG|FSL\nMETHOD_ENTRY|[2]|01p2|FSL.Eng', ['FSL'], []],
    ['ENTERING_MANAGED_PKG|FSL\nMETHOD_ENTRY|[2]|01p2|FSL.Engine.r', ['FSL', 'FSL.Engine'], []],
    ['CONSTRUCTOR_ENTRY|[2]|01p2|<init>(Str', [], []],
    ['CONSTRUCTOR_ENTRY|[2]|01p2|<init>()|Rea', [], []],
    ['METHOD_ENTRY|[2]|01p2|Reader.read()\nMETHOD_EXIT|[2]|01p2|Reader.r', ['Reader'], ['read']],
    [`${unit}|01p0000`, [], []],
    [`${unit}|01p2|Reader.r`, [], []], // or a class in a package
    [`${unit}|01p2|Reader.read(`, ['Reader'], []],
    [`${unit}|01q2|Trig on Order trigger event Bef`, [], []],
    [`${unit}|01q2|Trig on Order trigger event BeforeInsert|__sf`, ['Order', 'Trig'], ['BeforeInsert']],
    [`${unit}|Validation:Ord`, [], []],
    ['ENTERING_MANAGED_PKG|vlocity_c', [], []],
    ['LIMIT_USAGE_FOR_NS|vlocity_c', [], []],
    [`${flow}|Update_Or`, [null], []],
    [`${flow}|Order | After S`, [null], []],
    [`${flow}|Update_Order\nFLOW_BULK_ELEMENT_BEGIN|FlowRecordLookup|Get_Or`, ['Update_Order'], []],
    [`${flow}|Update_Order\nFLOW_SUBFLOW_DETAIL|id|Sub`, ['Update_Order'], []],
    [`${flow}|Update_Order\nFLOW_SUBFLOW_DETAIL|id|Subflow|`, ['Update_Order'], ['Subflow']],
    ['VALIDATION_RULE|03d|Rul', [], []]
  ];
  for (const [lines, components, details] of cases) {
    for (const [log, tx] of cutLogs(logOf([CALLER.slice(0, 2), lines]).slice(0, -1))) {
      assert.ok(tx.truncated, log);
      assert.deepEqual(names(tx), ['Caller.run', 'Caller', ...components], log);
      assert.deepEqual(labels(tx), details, log);
      assert.equal(tx.accounts.length, 1, log);
    }
  }
});

test('a transaction takes no title from a name that may not be whole', () => {
  const title = (unit: string) => read('EXECUTION_STARTED', `CODE_UNIT_STARTED|[EXTERNAL]|${unit}${MAX_SIZE}`).title;
  for (const unit of ['01p1', '01p1|Call', '01p1|Caller.ru', 'execute_anon']) {
    assert.equal(title(unit), null, unit);
  }
  assert.equal(title('01p1|Caller.run('), 'Caller.run');
});

test('a package entry with a cut name does not take in the next one', () => {
  const tx = caller(
    ['ENTERING_MANAGED_PKG|FSL', 'METHOD_ENTRY|[2]|01p2|FSL.Engine.run()', `ENTERING_MANAGED_PKG|F${MAX_SIZE}`],
    ['ENTERING_MANAGED_PKG|FSL', 'METHOD_EXIT|[2]|01p2|FSL.Engine.run()']
  );
  const visits = (name: string) => tx.spans.filter(span => tx.nodes[span.node]!.name === name).length;
  assert.deepEqual([visits('FSL'), visits('FSL.Engine')], [2, 1]);
});

test('what a cut line launches or names has a whole name', () => {
  for (const [method, launches] of [
    ['System.schedule', 0], // or System.scheduleBatch
    ['System.enqueueJob', 0],
    ['System.schedule(', 1],
    ['System.enqueueJob(Obj', 1]
  ] as const) {
    const tx = readTransaction(endingIn(`SYSTEM_METHOD_ENTRY|[2]|${method}${MAX_SIZE}`));
    assert.equal(tx.dispatches.length, launches, method);
  }
  const call = 'METHOD_ENTRY|[2]||omnistudio.IntegrationProcedureService.runIntegrationService(String)';
  for (const [debug, name] of [
    ['IP_START Order_En', null],
    ['IP_START Order_Enrich ', 'Order_Enrich'],
    ['start\nIP_START Order_En', null]
  ] as const) {
    assert.deepEqual(kinds(caller(`USER_DEBUG|[1]|DEBUG|${debug}${MAX_SIZE}`, call), 'ip'), [name], debug);
  }
});

test('the text of an error has neither the marker nor the fields after it', () => {
  for (const [line, text] of [
    ['EXCEPTION_THROWN|[3]|System.NullPointerException: Attempt to', 'System.NullPointerException: Attempt to'],
    ['FATAL_ERROR|System.LimitException: Too many\nClass.Caller.r', 'System.LimitException: Too many'],
    ['FLOW_ELEMENT_ERROR|The record was lo', 'The record was lo'],
    ['FLOW_ELEMENT_ERROR|The record was locked|FlowRecordCre', 'The record was locked'],
    ['FLOW_ELEMENT_ERROR|The record was locked|FlowRecordCreate|Make_Or', 'The record was locked'],
    ['FLOW_ELEMENT_ERROR|Locked | by another user\nTry ag', 'Locked | by another user'],
    ['EXCEPTION_THROWN|[3]|', null],
    ['FATAL_ERROR|', null]
  ] as const) {
    for (const marker of ['', MAX_SIZE]) {
      const errors = readTransaction(endingIn(line + marker)).errors.map(error => error.text);
      assert.deepEqual(errors, text === null ? [] : [text], line + marker);
    }
  }
});

test('a log that stops before its end is truncated', () => {
  const callout = 'CALLOUT_REQUEST|[6]|System.HttpRequest[Endpoint=https://a.example/path, Method=GET]';
  for (const lines of [
    [],
    SELECT[0]!,
    'CALLOUT_REQUEST_',
    [callout, 'CALLOUT_RES'],
    ['DML_BEGIN|[7]|Op:Update|Type:Order|Rows:1', 'DML_E'],
    'CODE_UNIT_FINISHED|Caller.run()'
  ]) {
    const log = logOf([CALLER.slice(0, 2), lines]);
    for (const text of [log, log.trimEnd(), onWindows(log)]) {
      assert.ok(readTransaction(text).truncated, text);
    }
  }
  const openFlow = logOf(['FLOW_START_INTERVIEWS_BEGIN|1', 'FLOW_ELEMENT_ERROR|Locked', 'Try ag']).trimEnd();
  assert.ok(readTransaction(openFlow).truncated, 'the text can go on while a flow is open');
});

test('a log that stops inside the name of an event is truncated', () => {
  const done = logOf(['EXECUTION_STARTED', 'EXECUTION_FINISHED']);
  const last = (text: string) => readTransaction(`${done}16:00:00.2 (2000000)|${text}`).truncated;
  for (const name of ['CUMULATIVE_PROF', 'SAVEPOINT_SE', 'CODE_UNIT_STAR']) {
    assert.ok(last(name) && last(name + MAX_SIZE), name);
    assert.ok(!last(`${name}\n`), `${name}: a whole line of a type that is not known`);
  }
  for (const text of ['HEAP_ALLOCATE|[1]|Bytes:8', 'SOMETHING_NEW', 'HEAP_ALLOCATE|[1]|Bytes:8\nany text']) {
    assert.ok(last(text + MAX_SIZE), `${text}: the marker says so`);
  }
});

test('a whole log is not truncated, with or without its last line end', () => {
  const open = ['EXECUTION_STARTED', 'METHOD_ENTRY|[1]|01p1|Caller.run()'];
  for (const [steps, expected] of [
    [
      [CALLER, SELECT, INSERT, CALLER_END],
      [1, 3, 1, 3, 0]
    ],
    [SELECT, [1, 3, 0, 0, 0]],
    [[open, 'EXECUTION_FINISHED'], NOTHING],
    // After an exception, an exit that fits no frame closes them all.
    [[open, 'EXCEPTION_THROWN|[1]|System.X: x', 'CODE_UNIT_FINISHED|Caller.run()'], NOTHING],
    // These events have no exit line.
    [['EXECUTION_STARTED', 'EXECUTION_FINISHED', 'WF_RULE_INVOCATION|x'], NOTHING],
    [['EXECUTION_STARTED', 'EXECUTION_FINISHED', 'VF_APEX_CALL_START|[1]|01p||Page__severitymessages'], NOTHING]
  ] as const) {
    const log = logOf(steps);
    for (const text of [log, log.trimEnd(), onWindows(log), onWindows(log).trimEnd()]) {
      const tx = readTransaction(text);
      assert.equal(tx.truncated, false, text);
      assert.deepEqual(logged(tx), expected, text);
    }
  }
  const lastQueryFailed = logOf([SELECT, SELECT[0]!]).replace('APEX_CODE,FINE', 'APEX_CODE,NONE');
  assert.equal(readTransaction(lastQueryFailed).truncated, false, 'such a log never says that a query failed');
});

test('an error that quotes how a log is cut does not say that this one is', () => {
  for (const text of ['toString', 'Skipped-Lines', 'Max-Size-reached']) {
    assert.equal(caller(`FATAL_ERROR|${text}`).truncated, false, text);
    assert.equal(caller(`EXCEPTION_THROWN|[1]|${text}\nSystem.LimitException`).truncated, false, text);
  }
});

test('an event cut after its name keeps its time and states nothing else', () => {
  const at = (steps: string[], name: string) => `${logOf([CALLER, steps])}16:00:00.8 (9000000)|${name}`;
  const query = (text: string) => [QUERY + text];
  const cases: [string[], string, number[], number][] = [
    [query('SELECT COUNT() FROM Account'), 'SOQL_EXECUTE_END', [1, 1, 0, 0, 0], 8],
    [query('SELECT Id FROM Account'), 'SOQL_EXECUTE_END', ONE_SOQL, 8],
    [[], 'CALLOUT_REQUEST', NOTHING, 8],
    [[], 'SOQL_EXECUTE_BEGIN', NOTHING, 8],
    [[], 'DML_BEGIN', ONE_DML, 8],
    [query('SELECT COUNT() FROM Account'), 'SOQL_EXECUTE_EN', ONE_SOQL, 3],
    [query('SELECT COUNT() FROM Account'), 'DML_BEGI', ONE_SOQL, 3]
  ];
  for (const [steps, name, expected, duration] of cases) {
    const log = at(steps, name);
    for (const text of [
      log,
      onWindows(log),
      log + MAX_SIZE,
      `${log}\n${SKIPPED}\n`,
      onWindows(`${log}\n${SKIPPED}\n`)
    ]) {
      const tx = readTransaction(text);
      assert.deepEqual([tx.truncated, logged(tx), tx.duration], [true, expected, duration], text);
    }
  }
});

test('what comes after a cut still counts', () => {
  const whole = [1, 3, 1, 3, 1];
  for (const [line, cut] of [
    ['DML_BEG', NOTHING],
    ['DML_BEGIN|[7]|Op:Insert|Type:Acc', ONE_DML],
    [`${QUERY}SELECT Id`, NOTHING],
    [`${QUERY}SELECT Id FROM Case\nSOQL_EXECUTE_END|[5]|Ro`, ONE_SOQL],
    ['CALLOUT_REQUEST|[6]|System.HttpRequest[Endpoint=https://a.exam', ONE_CALLOUT]
  ] as const) {
    // The text right after the marker is of a line that the log does not show.
    const text = logOf([CALLER, line === 'DML_BEG' ? `16:00:00.1 (4000000)|${line}` : line, SKIPPED, 'from Case']);
    const rest = [SELECT, INSERT, CALLOUT].flat().map((step, i) => `16:00:00.1 (${20 + i}000000)|${step}\n`);
    const tx = readTransaction(text + rest.join(''));
    assert.ok(tx.truncated, line);
    assert.deepEqual(
      logged(tx),
      whole.map((n, i) => n + cut[i]!),
      line
    );
    assert.deepEqual(names(tx), ['Caller.run', 'Caller', 'Order', 'host'], line);
  }
});

test('a whole line counts right before a skipped part', () => {
  for (const [lines, expected] of [
    [[`${QUERY}SELECT Code__c FROM Record__c `], ONE_SOQL],
    [[`${QUERY}SELECT Code__c FROM Record__c`], ONE_SOQL],
    [
      [`${QUERY}SELECT Code__c FROM Record__c`, 'SOQL_EXECUTE_END|[5]|Rows:17'],
      [1, 17, 0, 0, 0]
    ],
    [['DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:12'], [0, 0, 1, 12, 0]]
  ] as const) {
    for (const marker of [SKIPPED, MAX_SIZE]) {
      const tx = caller(lines, marker);
      assert.deepEqual([tx.truncated, logged(tx)], [true, expected], lines.join());
    }
  }
});

test('a line of text that looks like a cut event is text', () => {
  for (const text of [
    'Item (1)|',
    'Row (12)|SOQL',
    'Row (12)|DML_BEGIN',
    'Row (12)|DML_BEGIN|7',
    '42',
    '16:00:00.4 (4'
  ]) {
    const tx = caller('USER_DEBUG|[1]|DEBUG|table:', text, SELECT, INSERT);
    assert.deepEqual([tx.truncated, logged(tx)], [false, [1, 3, 1, 3, 0]], text);
  }
  const tx = caller(`${QUERY}SELECT Id FROM Account WHERE Name IN ('\nitem (1)|\n')`);
  assert.equal(labels(tx).at(-1), "SELECT Id FROM Account WHERE Name IN ('\nitem (1)|\n')");
  assert.equal(tx.truncated, false);
});

test('the last line is a cut time only when the next event can have it', () => {
  const shownAt = (clock: string, text: string) => {
    const log = `${logOf([CALLER, `${QUERY}SELECT Id FROM Account LIMIT`], `${clock}.4`)}${text}`;
    const query = labels(readTransaction(log)).find(label => label?.startsWith('SELECT'));
    return query!.slice('SELECT Id FROM Account LIMIT'.length).trim();
  };
  for (const text of ['42', '12:30', '2', '17', '15:49:59.9 (5000000)', '16:10:01', '24', 'Item (1)|']) {
    assert.equal(shownAt('16:00:00', text), text);
  }
  const next = '16:00:00.5 (5000000)';
  for (let end = 1; end <= next.length; end++) {
    assert.equal(shownAt('16:00:00', next.slice(0, end)), '', next.slice(0, end));
  }
  // A transaction runs for up to 10 minutes, also past midnight, and the clock can go back.
  for (const [last, text] of [
    ['16:00:00', '16:10:00'],
    ['16:00:00', '15:50:00'],
    ['23:59:58', '00:0'],
    ['00:00:03', '23:5']
  ] as const) {
    assert.equal(shownAt(last, text), '', text);
  }
});

test('the last line of a log with nothing open can be text, but not after a lost part', () => {
  const done = ['EXECUTION_STARTED', 'EXECUTION_FINISHED'];
  const debug = logOf([done, 'USER_DEBUG|[1]|DEBUG|total:']);
  for (const text of ['1', '16', '16:00']) {
    assert.equal(readTransaction(debug + text).truncated, false, text);
    assert.equal(readTransaction(`${debug}${SKIPPED}\n${text}`).truncated, true, text);
    assert.equal(readTransaction(logOf(done) + text).truncated, true, `${text}: the last event takes no text`);
  }
  for (const [fields, whole, cut] of [
    ['Id', 12, 0],
    ['COUNT()', 1, 1]
  ] as const) {
    const log = logOf([done, SKIPPED, `${QUERY}SELECT ${fields} FROM Account`, 'SOQL_EXECUTE_END|[5]|Rows:12']);
    assert.deepEqual(logged(readTransaction(log)), [1, whole, 0, 0, 0], 'the line ended');
    assert.deepEqual(logged(readTransaction(log.trimEnd())), [1, cut, 0, 0, 0], 'the number can go on');
  }
});

test('a cut inside a character leaves it out', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const decode = (...parts: Uint8Array[]) => new TextDecoder().decode(Buffer.concat(parts));
  const log = endingIn(`${QUERY}SELECT Id FROM Account WHERE Name = 'ação €'`);
  for (let end = log.indexOf('WHERE'); end < bytes(log).length; end++) {
    const tx = readTransaction(decode(bytes(log).subarray(0, end)));
    const shown = labels(tx).at(-1)!;
    assert.ok(tx.truncated && log.includes(shown.trimEnd()), shown);
  }
  for (const [query, expected] of [
    ['SELECT Id FROM Account\n', ONE_SOQL],
    ['SELECT Id\nFROM Account\n\n', ONE_SOQL],
    ['SELECT Id FROM Account', NOTHING],
    ['SELECT Id FROM\n', NOTHING]
  ] as const) {
    for (const character of ['\u00a0', '€', '😀']) {
      for (let size = 1; size < bytes(character).length; size++) {
        const part = bytes(character).subarray(0, size);
        for (const marker of ['', MAX_SIZE]) {
          const tx = readTransaction(decode(bytes(endingIn(QUERY + query)), part, bytes(marker)));
          assert.deepEqual([tx.truncated, logged(tx)], [true, expected], `${query}, ${size} bytes of ${character}`);
        }
      }
    }
  }
});

test('a cut inside a Windows line end adds nothing to the query', () => {
  const query = `${QUERY}SELECT Id FROM Account\nWHERE a = 1`;
  const log = onWindows(logOf([CALLER, query, 'SOQL_EXECUTE_END|[5]|Rows:1', query])).replace(/\n$/, MAX_SIZE);
  const tx = readTransaction(log);
  const shown = tx.details.flat().filter(detail => detail.kind === 'soql');
  assert.deepEqual(
    shown.map(({ label, count }) => [label, count]),
    [['SELECT Id FROM Account WHERE a = 1', 2]]
  );
});
