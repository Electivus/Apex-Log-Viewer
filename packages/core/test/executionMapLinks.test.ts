import assert from 'node:assert/strict';
import test from 'node:test';

import {
  linkTransactions,
  readTransaction,
  type PlacedTransaction,
  type Transaction
} from '../src/executionMap/index.ts';
import { block, FSL, logOf, type Lines } from './support/executionMapLogs.ts';

const FUTURE = '@future';
const REQUEST = 'Order.send()';
const START = 'EXECUTION_STARTED';
const unit = (name: string) => `CODE_UNIT_STARTED|[EXTERNAL]|01p1|${name}`;
const made = (name: string, line = 5, inside: Lines = []): Lines[] => [
  `CONSTRUCTOR_ENTRY|[${line}]|01p2|<init>()|${name}`,
  inside,
  `CONSTRUCTOR_EXIT|[${line}]|01p2|<init>()|${name}`
];
const launch = (method = 'System.enqueueJob', line = 8): Lines[] => [
  `SYSTEM_METHOD_ENTRY|[${line}]|${method}(Object)`,
  `SYSTEM_METHOD_EXIT|[${line}]|${method}(Object)`
];
const queued = (used: number | string, namespace = '(default)') =>
  block(namespace, { 'Number of queueable jobs added to the queue': used });
const futures = (used: number | string, namespace = '(default)') =>
  block(namespace, { 'Number of future calls': used });
const publish = (event: string) => [`DML_BEGIN|[3]|Op:Insert|Type:${event}|Rows:1`, 'DML_END|[3]'];
const onEvent = (object: string, name = 'OnSent', event = 'AfterInsert') =>
  `CODE_UNIT_STARTED|[EXTERNAL]|01q1|${name} on ${object} trigger event ${event}|__sfdc_trigger/${name}`;
const userInfo = (id: string) => `USER_INFO|[EXTERNAL]|${id}|someone@example.com|(GMT) Greenwich Mean Time|GMTZ`;

function at(clock: string, ...steps: Lines[]): Transaction {
  return readTransaction(logOf([START, steps], clock));
}

const execute = (name: string) => `METHOD_ENTRY|[1]|01p2|${name}.execute(System.QueueableContext)`;
const job = (name: string, ...steps: Lines[]) => at('16:00:05.0', steps, unit(name), execute(name));

function links(...transactions: Transaction[]) {
  return linkTransactions(transactions.map(transaction => ({ transaction, startedAt: transaction.start })));
}

function launchers(...transactions: Transaction[]): (number | null)[] {
  const found: (number | null)[] = transactions.map(() => null);
  for (const { transaction, launcher } of links(...transactions)) {
    found[transaction] = launcher && launcher.transaction;
  }
  return found;
}

const launched = (...steps: Lines[]) => at('16:00:00.1', steps).dispatches.map(({ kind, name }) => [kind, name]);

test('a job finds the transaction that put it in the queue', () => {
  const parent = at('16:00:00.1', unit('Caller.run()'), made('Job'), launch());
  const child = at('16:00:09.1', unit('Job'), 'METHOD_ENTRY|[1]|01p2|Job.execute(QueueableContext)');
  assert.deepEqual(links(child, parent), [
    { transaction: 1, entry: 'apex', launcher: null },
    {
      transaction: 0,
      entry: 'queueable',
      launcher: { transaction: 1, dispatch: 0, matchedBy: 'name', othersFit: false }
    }
  ]);
});

test('the clock that the transactions share orders them, not the one of each log', () => {
  const parent = at('16:00:00.1', made('Job'), launch());
  const child = at('03:00:00.1', unit('Job'));
  const placed = (childAt: number) =>
    linkTransactions([
      { transaction: child, startedAt: childAt },
      { transaction: parent, startedAt: 1000 }
    ]).find(link => link.transaction === 0)!.launcher?.transaction;
  assert.equal(placed(2000), 1);
  assert.equal(placed(1000 + parent.duration - 999), 1, 'each log rounds its start down to the second');
  assert.equal(placed(1000 + parent.duration - 1000), undefined, 'a job does not start before its launcher ends');
});

test('a job or a future never comes from a transaction that ran as another user', () => {
  const [one, other] = ['005000000000001', '005000000000002'].map(userInfo);
  const parents = (user: Lines) => at('16:00:00.1', user, made('Job'), launch(), futures(1));
  const future = (user: Lines) =>
    at(
      '16:00:05.0',
      user,
      unit('FutureHandler - state load'),
      'CODE_UNIT_FINISHED|FutureHandler',
      unit('Notice.send()')
    );
  for (const child of [(user: Lines) => job('Job', user), future]) {
    assert.deepEqual(launchers(parents(one!), child(one!)), [null, 0]);
    assert.deepEqual(launchers(parents(one!), child(other!)), [null, null]);
    assert.deepEqual(launchers(parents([]), child(other!)), [null, 0], 'the log does not say who ran it');
    assert.deepEqual(launchers(parents(one!), child([])), [null, 0]);
    assert.deepEqual(launchers(parents(other!), parents(one!), child(one!)), [null, null, 1]);
  }
});

const run = (startedAt: number) => ({
  transaction: at('16:00:00.1', unit('Caller.run()'), made('Job'), launch(), 'EXECUTION_FINISHED'),
  startedAt
});
const jobAt = (startedAt: number, name = 'Job') => ({ transaction: job(name), startedAt });

function launchersAt(...placed: PlacedTransaction[]): (number | undefined)[] {
  const links = linkTransactions(placed);
  return placed.map((_, place) => links.find(link => link.transaction === place)!.launcher?.transaction);
}

test('a job whose log is missing does not move the jobs of the runs after it', () => {
  const none = undefined;
  const [first, second, third] = [run(0), run(20_000), run(40_000)];
  const [jobOfFirst, jobOfSecond, jobOfThird] = [jobAt(1000), jobAt(21_000), jobAt(41_000)];
  assert.deepEqual(
    launchersAt(first, jobOfFirst, second, jobOfSecond, third, jobOfThird),
    [none, 0, none, 2, none, 4],
    'every log is here'
  );
  assert.deepEqual(launchersAt(first, second, jobOfSecond, third, jobOfThird), [none, none, 1, none, 3]);
  assert.deepEqual(launchersAt(first, second, third, jobOfThird), [none, none, none, 2]);
  assert.deepEqual(
    launchersAt(first, second, jobOfSecond, jobOfThird),
    [none, none, 1, 0],
    'a late job does not change the links before it'
  );
});

test('jobs of two runs that overlap start in the order they were launched', () => {
  assert.deepEqual(launchersAt(run(0), run(2000), jobAt(4000), jobAt(5000)), [undefined, undefined, 0, 1]);
  assert.deepEqual(launchersAt(run(0), run(2000), jobAt(1000), jobAt(5000)), [undefined, undefined, 0, 1]);
});

test('a link says when another transaction could have launched the job', () => {
  const unsure = (...placed: PlacedTransaction[]) =>
    linkTransactions(placed).flatMap(({ launcher }) => (launcher ? [launcher.othersFit] : []));
  assert.deepEqual(unsure(run(0), jobAt(1000), run(40_000), jobAt(41_000)), [false, false], 'the runs are apart');
  assert.deepEqual(unsure(run(0), run(2000), jobAt(4000), jobAt(5000)), [true, true], 'also once one launch is taken');
  assert.deepEqual(unsure(run(0), run(2000), jobAt(1000), jobAt(5000)), [false, true]);
  const unnamed = { transaction: at('16:00:00.1', queued(1)), startedAt: 500 };
  assert.deepEqual(unsure(run(0), unnamed, jobAt(1000)), [true], 'the other launch has no name');
});

test('a launch waits 10 minutes for a job that it names, and 30 seconds for any other', () => {
  const launcherOf = (launch: Transaction, after: number) =>
    linkTransactions([
      { transaction: launch, startedAt: 0 },
      { transaction: job('Job'), startedAt: launch.duration + after }
    ])[1]!.launcher;
  const named = run(0).transaction;
  const unnamed = at('16:00:00.1', unit('Caller.run()'), queued(1), 'EXECUTION_FINISHED');
  assert.equal(launcherOf(named, 30_000)?.othersFit, false);
  assert.equal(launcherOf(named, 30_001)?.othersFit, true, 'the log of a later launcher can be missing');
  assert.equal(launcherOf(named, 600_000)?.matchedBy, 'name');
  assert.equal(launcherOf(named, 600_001), null);
  assert.equal(launcherOf(unnamed, 30_000)?.matchedBy, 'time');
  assert.equal(launcherOf(unnamed, 30_001), null);
});

test('a launch that is late gives way to one that is not', () => {
  const maker = { transaction: at('16:00:00.1', made('Job'), queued(1)), startedAt: 50_000 };
  const unnamed = { transaction: at('16:00:00.1', queued(1)), startedAt: 50_000 };
  assert.deepEqual(launchersAt(run(0), maker, jobAt(51_000)), [undefined, undefined, 1]);
  assert.deepEqual(launchersAt(run(0), unnamed, jobAt(51_000)), [undefined, undefined, 0], 'time alone says less');
  assert.deepEqual(launchersAt(run(0), run(2000), jobAt(61_000), jobAt(62_000)), [undefined, undefined, 0, 1]);
});

test('a job waits for its launcher to end, and an event does not', () => {
  const long = (name: string, ...launches: Lines[]) => {
    const transaction = at('16:00:00.1', unit('Caller.run()'), launches, 'EXECUTION_FINISHED');
    return { transaction: { ...transaction, title: name, duration: 9000 }, startedAt: 0 };
  };
  const onSent = at('16:00:05.0', onEvent('Order_Sent__e'));
  const launcher = long('Caller.run', made('Job'), launch(), publish('Order_Sent__e'));
  assert.deepEqual(launchersAt(launcher, { transaction: onSent, startedAt: 2000 }, jobAt(2000)), [
    undefined,
    0,
    undefined
  ]);
  assert.deepEqual(launchersAt(launcher, jobAt(9000)), [undefined, 0]);
});

test('the subscriber of an event runs as another user', () => {
  const [one, other] = ['005000000000001', '005000000000002'].map(userInfo);
  const parent = at(
    '16:00:00.1',
    one!,
    unit('Caller.run()'),
    'SYSTEM_METHOD_ENTRY|[3]|EventBus.publish(SObject)',
    publish('Order_Sent__e')
  );
  const child = at('16:00:05.0', other!, onEvent('Order_Sent__e'));
  assert.deepEqual(links(parent, child)[1], {
    transaction: 1,
    entry: 'event',
    launcher: { transaction: 0, dispatch: 0, matchedBy: 'name', othersFit: false }
  });
});

test('a trigger that cannot be of an event does not take one', () => {
  const publisher = at('16:00:00.1', unit('Caller.run()'), publish('Invoice__e'));
  const launcher = (...steps: Lines[]) => launchers(publisher, at('16:00:05.0', steps))[1];
  assert.equal(launcher(onEvent('Invoice')), 0, 'the log can leave the suffix out');
  assert.equal(launcher(onEvent('Invoice__e')), 0);
  assert.equal(launcher(onEvent('Invoice__c')), null);
  assert.equal(launcher(onEvent('Invoice', 'OnInvoice', 'BeforeUpdate')), null);
  assert.equal(
    launcher(onEvent('Invoice'), publish('Invoice__c')),
    0,
    'the trigger writes the object of the same name'
  );
  const platform = 'USER_INFO|[EXTERNAL]|005000000000002|autoproc@example.com|(GMT) Greenwich Mean Time|GMTZ';
  assert.equal(at('16:00:05.0', platform, onEvent('Invoice', 'OnInvoice', 'BeforeUpdate')).entry, 'trigger');
  assert.equal(at('16:00:05.0', platform, onEvent('Invoice')).entry, 'event');
});

test('an event launches every trigger that listens to it, each one once', () => {
  const publisher = (startedAt: number) => ({
    transaction: at('16:00:00.1', unit('Caller.run()'), publish('Order_Sent__e')),
    startedAt
  });
  const heard = (name: string, startedAt: number) => ({
    transaction: at('16:00:05.0', onEvent('Order_Sent', name)),
    startedAt
  });
  const none = undefined;
  assert.deepEqual(launchersAt(publisher(0), heard('Billing', 2000), heard('Shipping', 2100)), [none, 0, 0]);
  assert.deepEqual(launchersAt(publisher(0), heard('Billing', 2000), heard('Billing', 2100)), [none, 0, none]);
  assert.deepEqual(
    launchersAt(
      ...[publisher(0), publisher(1000)],
      ...[heard('Billing', 2000), heard('Shipping', 2100), heard('Shipping', 2200), heard('Billing', 2300)]
    ),
    [none, none, 0, 0, 1, 1],
    'each trigger gets them in the order they were published'
  );
});

test('a fatal error takes back the jobs of the work that it undoes', () => {
  const fatal = (text = 'System.DmlException: no') => `FATAL_ERROR|${text}`;
  const end = 'CODE_UNIT_FINISHED|x';
  const inTrigger = (...steps: Lines[]) => [
    'DML_BEGIN|[3]|Op:Insert|Type:Order|Rows:1',
    onEvent('Order', 'OnOrder'),
    steps,
    [end, 'DML_END|[3]']
  ];
  const enqueue = (name: string) => [made(name), launch()];
  const started = (...steps: Lines[]) =>
    at('16:00:00.1', unit('Caller.run()'), steps, end, 'EXECUTION_FINISHED')
      .dispatches.filter(({ takenBack }) => !takenBack)
      .map(({ kind, name }) => name ?? kind);
  assert.deepEqual(started(enqueue('Job'), futures(1)), ['Job', 'future']);
  assert.deepEqual(started(enqueue('Job'), 'EXCEPTION_THROWN|[4]|System.X: x', fatal()), []);
  assert.deepEqual(started(enqueue('Job'), fatal(), [end, futures(1)]), [], 'the last counters come after the error');
  assert.deepEqual(started(enqueue('Job'), 'EXCEPTION_THROWN|[4]|System.X: x'), ['Job'], 'the error can be caught');
  assert.deepEqual(started(publish('Sent__e'), fatal()), ['Sent'], 'an event can be published at once');

  const caught = [enqueue('Before'), inTrigger(enqueue('Inside'), fatal()), enqueue('After')];
  assert.deepEqual(started(caught), ['Before', 'After'], 'the caller of a trigger can catch its error');
  const limit = fatal('System.LimitException: Too many SOQL queries: 101');
  const stopped = [enqueue('Before'), inTrigger(enqueue('Inside'), limit)];
  assert.deepEqual(started(stopped), [], 'nothing ran after the limit');
  assert.deepEqual(started(stopped, enqueue('After')), ['Before', 'After'], 'the platform caught it, and code ran');

  const failed = at('16:00:00.1', unit('Caller.run()'), enqueue('Job'), fatal());
  assert.deepEqual(launchers(failed, job('Job')), [null, null]);
});

test('a counter shows the jobs that no line does', () => {
  const ofJob = ['queueable', 'Job'];
  const unknown = ['queueable', null];
  for (const [steps, expected] of [
    [[made('Job'), launch('System.enqueueJob', 5), queued(1), queued(1)], [ofJob]],
    [
      [made('Job'), launch('System.enqueueJob', 5), queued(3)],
      [ofJob, unknown, unknown]
    ],
    [
      [made('Job'), launch('System.enqueueJob', 5), queued(1), queued(3)],
      [ofJob, unknown, unknown]
    ],
    [
      [made('Job'), launch('System.enqueueJob', 5), queued(1), launch('System.enqueueJob', 5), queued(3)],
      [ofJob, ofJob, unknown]
    ],
    [[made('Job'), launch('System.enqueueJob', 5), queued(0)], [ofJob]]
  ] as const) {
    assert.deepEqual(launched(...steps), expected);
  }
});

test('a damaged counter does not launch more than a transaction can', () => {
  for (const figure of [30_000_000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(launched(queued(figure)).length, 50);
    assert.equal(launched(futures(figure)).length, 50);
  }
  const blocks = Array.from({ length: 300 }, () => [futures(0), futures(50)]);
  assert.equal(launched(blocks).length, 10_000, 'and no log adds up to more than this');
});

test('a job has the class that its launcher made', () => {
  const other = (inside: Lines = []) => ['METHOD_ENTRY|[7]|01p3|Other.x()', inside, 'METHOD_EXIT|[7]|01p3|Other.x()'];
  for (const [name, steps, expected] of [
    ['in another line', [made('Job'), other(), launch()], ['Job']],
    ['another method made the other object', [made('Job'), other(made('Notice', 6)), launch()], ['Job']],
    ['the job made the other object', [made('Job', 5, made('Notice', 6)), launch()], ['Job']],
    ['in the line of the launch', [made('Notice', 6), made('Job', 8), launch()], ['Job']],
    ['two jobs', [made('Job'), launch(), made('Notice', 6), launch()], ['Job', 'Notice']],
    ['the same object again', [made('Job'), launch(), launch()], ['Job', 'Job']],
    ['it can be either one', [made('Job'), made('Notice', 6), launch()], [null]],
    ['a method that made no object', [other(), launch()], [null]]
  ] as const) {
    const found = launched(unit('Caller.run()'), ...steps).map(([, job]) => job);
    assert.deepEqual(found, expected, name);
  }
  for (const [method, kind] of [
    ['System.enqueueJob', 'queueable'],
    ['Database.executeBatch', 'batch'],
    ['System.schedule', 'scheduled']
  ] as const) {
    assert.deepEqual(launched(unit('Caller.run()'), made('Job'), launch(method)), [[kind, 'Job']]);
  }
  assert.deepEqual(launched(made('Job'), launch('System.scheduleBatch')), [], 'another method, with a longer name');
});

test('a job with no name in the log of its launcher goes by time', () => {
  const unknown = at('16:00:00.1', unit('Caller.run()'), queued(1));
  const maker = (name: string) => at('16:00:00.1', unit('Caller.run()'), made(name), queued(1));
  assert.deepEqual(launchers(maker('Notice'), maker('Job'), unknown, job('Job'), job('Notice')), [
    null,
    null,
    null,
    1,
    0
  ]);
  const twoJobs = launchers(maker('Notice'), unknown, job('Job'), job('Job'));
  assert.deepEqual(twoJobs, [null, null, 1, 0], 'the launcher that ended first launched the first one');
  const either = at('16:00:00.1', made('Job'), made('Notice'), launch('System.enqueueJob', 6));
  assert.deepEqual(links(either, job('Job'))[1]!.launcher, {
    transaction: 0,
    dispatch: 0,
    matchedBy: 'time',
    othersFit: false
  });
});

test('a job is a queueable only when a log says so', () => {
  const entry = (...steps: Lines[]) => at('16:00:05.0', unit('Cleanup'), steps).entry;
  const method = (signature: string) => `METHOD_ENTRY|[1]|01p2|Cleanup.${signature}`;
  assert.equal(entry(), 'job');
  assert.equal(entry(execute('Cleanup')), 'queueable');
  assert.equal(entry(method('execute(Database.BatchableContext, List<SObject>)')), 'batch');
  assert.equal(entry(method('start(Database.BatchableContext)'), execute('Other')), 'batch', 'the platform calls it');
  assert.equal(entry(method('execute(System.SchedulableContext)')), 'scheduled');
  assert.equal(entry(method('execute(System.FinalizerContext)')), 'apex');
  assert.equal(entry(method('load()')), 'job');
  const launcher = at('16:00:00.1', unit('Caller.run()'), made('Cleanup'), launch());
  assert.equal(links(launcher, at('16:00:05.0', unit('Cleanup')))[1]!.entry, 'queueable', 'the launcher says it');
});

test('a batch and a scheduled job do not take the launch of another job', () => {
  const unnamed = at('16:00:00.1', unit('Other.run()'), queued(1));
  const launches = (method: string) =>
    at('16:00:00.1', unit('Caller.run()'), made('Cleanup'), launch(method), queued(1));
  const cleanup = (...steps: Lines[]) => at('16:00:05.0', unit('Cleanup'), steps);
  for (const [method, context] of [
    ['Database.executeBatch', 'Database.BatchableContext, List<SObject>'],
    ['System.schedule', 'System.SchedulableContext']
  ] as const) {
    const ran = cleanup(`METHOD_ENTRY|[1]|01p2|Cleanup.execute(${context})`);
    assert.deepEqual(launchers(launches(method), unnamed, ran), [null, null, null], method);
    assert.deepEqual(launchers(launches(method), unnamed, cleanup()), [null, null, null], `${method}, with no method`);
  }
  assert.deepEqual(launchers(unnamed, cleanup()), [null, null], 'nothing says that it is a queueable');
  const maker = at('16:00:00.1', unit('Caller.run()'), made('Cleanup'), queued(1));
  assert.deepEqual(launchers(maker, cleanup()), [null, 0], 'the launcher made one and put a job in the queue');
});

test('a page or a method that the browser calls does not take the launch of a job', () => {
  const launcher = at('16:00:00.1', unit('Other.run()'), queued(1));
  for (const text of ['VF: /apex/OrderPage', 'apex://OrderController/ACTION$save']) {
    assert.deepEqual(launchers(launcher, at('16:00:05.0', unit(text))), [null, null], text);
  }
});

test('a package launches only its own jobs', () => {
  const parent = at('16:00:00.1', queued(0), queued(1, 'FSL'));
  assert.deepEqual(
    parent.dispatches.map(({ kind, name, account }) => [kind, name, account]),
    [['queueable', null, FSL]]
  );
  assert.deepEqual(launchers(parent, job('Job'), job('FSL.Engine')), [null, null, 0]);
  const future = at('16:00:00.1', futures(0), futures(1, 'FSL'));
  assert.deepEqual(
    future.dispatches.map(({ kind, account }) => [kind, account]),
    [['future', FSL]]
  );
});

test('a job of a package goes by its name with the namespace', () => {
  const launcher = (clock: string, name: string) => at(clock, queued(0, 'FSL'), made(name), launch());
  const first = launcher('16:00:00.1', 'FSL.First');
  const second = launcher('16:00:00.2', 'FSL.Second');
  assert.deepEqual(
    first.dispatches.map(({ kind, name }) => [kind, name]),
    [['queueable', 'FSL.First']]
  );
  assert.deepEqual(launchers(first, job('FSL.First')), [null, 0]);
  assert.deepEqual(launchers(first, job('FSL.First.Part')), [null, 0], 'an inner class');
  assert.deepEqual(launchers(first, job('FSL.Second')), [null, null]);
  const [early, late] = [at('16:00:05.0', unit('FSL.Second')), at('16:00:06.0', unit('FSL.First'))];
  assert.deepEqual(launchers(first, second, early, late), [null, null, 1, 0], 'each job keeps its launcher');
});

function launching(fraction: number, runs: string, launches: readonly string[]): Transaction {
  const handler = 'FutureHandler - state load';
  const start = runs === FUTURE ? [unit(handler), `CODE_UNIT_FINISHED|${handler}`, unit('Notice.send()')] : unit(runs);
  const jobs = launches.filter(name => name !== FUTURE);
  return at(
    `16:00:00.${fraction}`,
    start,
    jobs.map(name => [made(name, 3), launch('System.enqueueJob', 3)]),
    futures(launches.length - jobs.length),
    'EXECUTION_FINISHED'
  );
}

test('transactions that can launch one another in a circle are all shown', () => {
  const cases: [[string, string[]][], number[], (number | null)[]][] = [
    [
      [
        ['Job', ['Job']],
        ['Job', ['Job']]
      ],
      [0, 1],
      [1, null]
    ],
    [
      [
        [REQUEST, ['Job']],
        ['Job', ['Job']],
        ['Job', ['Job']]
      ],
      [3, 2, 0],
      [null, 2, 0]
    ],
    [
      [
        ['A', ['B']],
        ['B', ['C']],
        ['C', ['A']]
      ],
      [0, 1, 2],
      [2, 0, null]
    ],
    [
      [
        ['A', ['B']],
        ['B', ['C']],
        ['C', [FUTURE]],
        [FUTURE, ['A']]
      ],
      [0, 1, 2, 3],
      [3, 0, 1, null]
    ],
    [
      [
        [FUTURE, [FUTURE]],
        [FUTURE, [FUTURE]]
      ],
      [0, 1],
      [1, null]
    ],
    [
      [
        ['Job', ['Job']],
        ['Job', ['Job']],
        ['Job', []],
        [REQUEST, ['Job']]
      ],
      [0, 1, 2, 3],
      [3, 0, 1, null]
    ]
  ];
  for (const [transactions, fractions, expected] of cases) {
    const all = transactions.map(([runs, launches], i) => launching(fractions[i]!, runs, launches));
    assert.deepEqual(launchers(...all), expected, JSON.stringify(transactions));
  }
});

test('every transaction is shown, whatever launches what in a second', () => {
  const kinds = [0, 3].flatMap(fraction =>
    [REQUEST, 'A', FUTURE].flatMap(runs =>
      [[], ['A'], [FUTURE]].map(launches => ({ fraction, runs, launches, tx: launching(fraction, runs, launches) }))
    )
  );
  for (const a of kinds) {
    for (const b of kinds) {
      for (const c of kinds) {
        const found = launchers(a.tx, b.tx, c.tx);
        for (let at of [0, 1, 2]) {
          for (let steps = 0; found[at] !== null; steps++) {
            assert.ok(steps < 3, `a loop hides ${JSON.stringify([a, b, c].map(({ tx, ...kind }) => kind))}`);
            at = found[at]!;
          }
        }
      }
    }
  }
});
