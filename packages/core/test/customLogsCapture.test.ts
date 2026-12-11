import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { AlvError } from '../src/errors.ts';
import type { CustomLogCaptureResult } from '../src/customLogs/contracts.ts';
import { customLogError } from '../src/customLogs/errors.ts';
import { createCaptureHub, type CaptureHub } from '../src/customLogs/events/capture.ts';
import { FLUSH_MAX } from '../src/customLogs/events/captureRules.ts';
import type { EventStore } from '../src/customLogs/events/store.ts';
import type { BusEvent, TransportFailure } from '../src/customLogs/events/transport.ts';
import {
  CHANNEL,
  ManualClock,
  busEvent,
  captureDeps,
  cursorOf,
  fakeTransport,
  instrumentStore,
  openStore,
  openWriter,
  readStored,
  seedCheckpoint,
  until,
  uuidOf,
  watcher,
  withProject,
  within,
  type DepsOptions
} from './support/captureHarness.ts';

const HOUR = 3_600_000;

type Settled = { result: CustomLogCaptureResult } | { error: unknown };

/**
 * A real store is older than its checkpoint: the checkpoint is rewritten at the clean end of every run, minutes or
 * days after the files it covers were written. Freshly seeded files sit within the writer's mtime slack of
 * `updatedAt` and hide that, so a test that depends on history being old ages it.
 */
function ageStoredFiles(store: EventStore, hours = 1): void {
  const past = new Date(Date.now() - hours * HOUR);
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(entryPath);
      else if (entry.name.endsWith('.ndjson')) fs.utimesSync(entryPath, past, past);
    }
  };
  walk(store.eventsRoot);
}

/** The outcome of a `watch` that may reject, observed without leaving a rejection unhandled. */
const settledOf = (promise: Promise<CustomLogCaptureResult>): Promise<Settled> =>
  promise.then(
    result => ({ result }),
    (error: unknown) => ({ error })
  );

function resultOf(settled: Settled): CustomLogCaptureResult {
  assert.ok('result' in settled, `the run failed: ${'error' in settled ? String(settled.error) : ''}`);
  return settled.result;
}

function errorOf(settled: Settled): AlvError {
  assert.ok('error' in settled, 'the run was expected to fail');
  assert.ok(settled.error instanceof AlvError, `an AlvError, got ${String(settled.error)}`);
  return settled.error;
}

const checkpointCursor = async (store: EventStore) => (await store.checkpoint())?.cursor;

const gapsOnScreen = (w: ReturnType<typeof watcher>) => {
  const shown = w.updates.at(-1)?.store;
  return shown?.state === 'captured' ? shown.gaps.map(gap => [gap.reason, gap.after, gap.before]) : [];
};

/** Event lines on disk, counting a re-stored copy that the readers would merge into one row. */
function storedLines(store: EventStore): number {
  return fs
    .readdirSync(store.eventsRoot, { recursive: true, encoding: 'utf8' })
    .filter(file => /^\d{4}-\d{2}-\d{2}[\\/]\d{2}\.[0-9a-f]{8}\.ndjson$/.test(file))
    .reduce(
      (count, file) =>
        count + fs.readFileSync(path.join(store.eventsRoot, file), 'utf8').split('\n').filter(Boolean).length,
      0
    );
}

async function tick(): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, 5));
}

function setup(store: EventStore, options: Partial<Omit<DepsOptions, 'store'>> = {}) {
  const clock = options.clock ?? new ManualClock();
  const transport = options.transport ?? fakeTransport();
  const deps = captureDeps({ ...options, store, clock, transport });
  const hub: CaptureHub = createCaptureHub();
  return { clock: clock as ManualClock, transport, deps, hub };
}

// ---------------------------------------------------------------------------------------------
// live only: start, prepareOnly, the gaps nothing captured

test('a run without follow subscribes to new events, stores what arrives, and ends timeLimit at its bound', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: false });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(3), busEvent(4), busEvent(5));
    await clock.advance(250);
    await until(
      async () => (await checkpointCursor(store)) === cursorOf(5),
      'the checkpoint at the last delivered event'
    );
    await until(() => w.rows().length === 3, 'the stored rows to reach the watcher');
    await clock.advance(120_000);

    const result = resultOf(await settledOf(done));
    assert.equal(result.outcome, 'timeLimit');
    assert.equal(result.delivered, 3);
    assert.equal(result.stored, 3);
    assert.deepEqual(
      result.allowance,
      { remaining: 10_000, max: 25_000, budget: 5_000 },
      'the result reports what /limits said when the run prepared'
    );
    assert.deepEqual(
      result.newGaps.map(gap => [gap.reason, gap.after]),
      [['notCapturing', busEvent(2).createdDate]],
      'what was published between the stored history and this subscription is a gap, never a backlog'
    );
    assert.equal(
      result.store.state === 'captured' ? result.store.gaps[0]?.before : undefined,
      busEvent(3).createdDate,
      'the first stored event closes it'
    );
    assert.equal((await readStored(store)).length, 5);
    assert.deepEqual(w.rows(), ['message 3', 'message 4', 'message 5']);
    assert.deepEqual(w.states(), ['connecting', 'live'], 'a watcher that left is not told about the end');
  });
});

test('prepareOnly writes the describe and reads the allowance but subscribes nothing and opens no gap', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1)]);
    const { transport, deps, hub } = setup(store, { allowance: { remaining: 8_412, max: 10_000 } });
    const w = watcher({ follow: true, prepareOnly: true });

    const result = resultOf(await settledOf(hub.watch(store.location, w.watcher, deps)));

    assert.equal(result.outcome, 'notStarted');
    assert.equal(transport.attempts.length, 0);
    assert.equal(deps.calls.describes, 1);
    assert.equal(deps.calls.allowances, 1);
    assert.equal((await store.describe())?.name, 'App_Log__e');
    assert.deepEqual(result.newGaps, []);
    assert.deepEqual(result.store.state === 'captured' ? result.store.gaps : undefined, []);
    assert.deepEqual(result.allowance, { remaining: 8_412, max: 10_000, budget: 4_206 });
    const last = w.updates[w.updates.length - 1]!;
    assert.deepEqual(last.allowance, { remaining: 8_412, max: 10_000, budget: 4_206 });
    assert.deepEqual(last.capture, { state: 'stopped', outcome: 'notStarted' });
    assert.deepEqual(
      deps.calls.runEvents.map(event => event.type === 'start' && event.from),
      ['none', false]
    );
    await openWriter(store);
  });
});

test('an allowance /limits could not give falls back to the default budget and reports no remaining', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { deps, hub } = setup(store, { allowance: undefined });
    const w = watcher({ follow: false, prepareOnly: true });
    const result = resultOf(await settledOf(hub.watch(store.location, w.watcher, deps)));
    assert.deepEqual(w.updates[w.updates.length - 1]!.allowance, { budget: 5_000 });
    assert.deepEqual(result.allowance, { budget: 5_000 });
  });
});

test('a first run opens no gap: the store starts with its subscription', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });
    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    w.abort();
    const result = resultOf(await settledOf(done));
    assert.equal(result.outcome, 'aborted');
    assert.deepEqual(result.newGaps, []);
    assert.deepEqual(
      deps.calls.runEvents.map(event => event.type === 'start' && event.from),
      ['new', false]
    );
  });
});

for (const [reason, seed] of [
  ['notCapturing', {}],
  ['orgChanged', { orgId: '00D000000000009AAA' }]
] as const) {
  test(`the ${reason} gap decided at start is on disk before the subscribe and reaches a watcher before any event is stored`, async () => {
    await withProject(async root => {
      const store = openStore(root);
      await seedCheckpoint(store, [busEvent(1), busEvent(2)], seed);
      const snapshots: Awaited<ReturnType<EventStore['coverage']>>[] = [];
      const transport = fakeTransport({ onOpen: async () => void snapshots.push(await store.coverage()) });
      const { deps, hub } = setup(store, { transport });
      const w = watcher({ follow: true });

      const done = hub.watch(store.location, w.watcher, deps);
      await transport.opened(0);

      const [snapshot] = snapshots;
      assert.deepEqual(snapshot?.state === 'captured' ? snapshot.gaps.map(gap => [gap.reason, gap.after]) : undefined, [
        [reason, busEvent(2).createdDate]
      ]);
      assert.deepEqual(gapsOnScreen(w), [[reason, busEvent(2).createdDate, undefined]]);
      w.abort();
      assert.deepEqual(
        resultOf(await settledOf(done)).newGaps.map(gap => gap.reason),
        [reason]
      );
    });
  });
}

test('a resubscribe after a drop opens a notCapturing gap after the last stored event, and the next stored event closes it', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);
    await until(() => w.rows().length === 1, 'the first event to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), []);

    attempt.emit({ type: 'down' });
    attempt.emit({ type: 'up' });
    attempt.subscribed();
    await until(() => gapsOnScreen(w).length === 1, 'the gap to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), [['notCapturing', busEvent(1).createdDate, undefined]]);

    attempt.events(busEvent(2));
    await clock.advance(250);
    await until(() => w.rows().length === 2, 'the next event to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), [['notCapturing', busEvent(1).createdDate, busEvent(2).createdDate]]);
    assert.deepEqual(w.states(), ['connecting', 'live', 'reconnecting', 'live']);
    w.abort();
    assert.equal(resultOf(await settledOf(done)).newGaps.length, 1);
  });
});

test('an unreadable delivery that nothing follows shows a watcher its gap', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);
    await until(() => w.rows().length === 1, 'the first event to reach the watcher');
    attempt.emit({ type: 'malformed' });

    await until(async () => {
      const coverage = await store.coverage();
      return coverage.state === 'captured' && coverage.gaps.length === 1;
    }, 'the gap on disk');
    await until(() => gapsOnScreen(w).length === 1, 'the gap to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), [['malformedEvent', busEvent(1).createdDate, undefined]]);
    w.abort();
    await settledOf(done);
  });
});

test('a gap found open at start is not new', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);

    const first = fakeTransport();
    const run1 = setup(store, { transport: first });
    const w1 = watcher({ follow: true });
    const done1 = run1.hub.watch(store.location, w1.watcher, run1.deps);
    await first.opened(0);
    w1.abort();
    assert.deepEqual(
      resultOf(await settledOf(done1)).newGaps.map(gap => gap.reason),
      ['notCapturing']
    );

    const second = fakeTransport();
    const run2 = setup(store, { transport: second });
    const w2 = watcher({ follow: true });
    const done2 = run2.hub.watch(store.location, w2.watcher, run2.deps);
    await second.opened(0);
    w2.abort();
    const result2 = resultOf(await settledOf(done2));
    assert.deepEqual(result2.newGaps, [], 'the open gap is reported by the store, not as new');
    assert.equal(result2.store.state === 'captured' ? result2.store.gaps.length : undefined, 1);
  });
});

// ---------------------------------------------------------------------------------------------
// durability: flush before emit, single flight, abort

test('a row reaches a watcher only after the append that stores it resolved', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    const guarded = instrumentStore(store, {
      append: async () => {
        log.push('append started');
        await gate;
      },
      appended: () => log.push('append resolved')
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(guarded.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);
    await until(() => log.includes('append started'), 'the flush to reach append');
    await tick();

    assert.deepEqual(w.rows(), [], 'nothing is shown while the batch is not on disk');
    assert.equal((await readStored(store)).length, 0);
    release();
    await until(() => w.rows().length === 1, 'the row after the append');
    assert.deepEqual(log, ['append started', 'append resolved']);
    assert.equal((await readStored(store)).length, 1);
    w.abort();
    resultOf(await settledOf(done));
  });
});

test('flushes are single-flight: advance calls land in the order append calls complete', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let appends = 0;
    const guarded = instrumentStore(store, {
      append: async events => {
        log.push(`append ${events.length}`);
        if (appends++ === 0) await gate;
      },
      appended: events => log.push(`appended ${events.length}`),
      advance: cursor => void log.push(`advance ${cursor}`)
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(guarded.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);
    await until(() => log.length === 1, 'the first flush to reach append');
    attempt.events(busEvent(2), busEvent(3));
    await clock.advance(250);
    await tick();
    assert.deepEqual(log, ['append 1'], 'a second flush waits for the first instead of appending beside it');

    release();
    await until(async () => (await checkpointCursor(store)) === cursorOf(3), 'both flushes to be checkpointed');
    assert.deepEqual(log, [
      'append 1',
      'appended 1',
      `advance ${cursorOf(1)}`,
      'append 2',
      'appended 2',
      `advance ${cursorOf(3)}`
    ]);
    w.abort();
    resultOf(await settledOf(done));
  });
});

test('a flush that finds the queue drained advances nothing', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const advanced: string[] = [];
    const guarded = instrumentStore(store, { advance: cursor => void advanced.push(cursor) });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(guarded.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);
    await until(async () => (await checkpointCursor(store)) === cursorOf(1), 'the first checkpoint');
    w.abort();
    const result = resultOf(await settledOf(done));

    assert.equal(result.outcome, 'aborted');
    assert.deepEqual(
      advanced,
      [cursorOf(1), cursorOf(1)],
      'the stop-time flush found nothing queued; the clean end re-sends the last flush'
    );
  });
});

test('an abort during a flush still stores and checkpoints the batch, and the checkpoint never passes stored data', async () => {
  for (const gated of ['append', 'advance'] as const) {
    await withProject(async root => {
      const store = openStore(root);
      let release!: () => void;
      const gate = new Promise<void>(resolve => (release = resolve));
      let reached = false;
      const hold = async () => {
        reached = true;
        await gate;
      };
      const guarded = instrumentStore(store, gated === 'append' ? { append: hold } : { advance: hold });
      const { clock, transport, deps, hub } = setup(guarded);
      const w = watcher({ follow: true });

      const settled = settledOf(hub.watch(guarded.location, w.watcher, deps));
      const attempt = await transport.opened(0);
      attempt.subscribed();
      attempt.events(busEvent(1), busEvent(2));
      await clock.advance(250);
      await until(() => reached, `the flush to reach ${gated}`);
      w.abort();
      await tick();

      const stored = (await readStored(store)).length;
      const cursor = await checkpointCursor(store);
      assert.equal(cursor, undefined, `while ${gated} is pending nothing is checkpointed`);
      assert.equal(stored, gated === 'append' ? 0 : 2, 'checkpoint (none) is at or below stored data');
      release();
      const result = resultOf(await settled);
      assert.equal(result.outcome, 'aborted');
      assert.equal(result.stored, 2);
      assert.equal(await checkpointCursor(store), cursorOf(2));
      assert.equal((await readStored(store)).length, 2);
    });
  }
});

test('a duplicate-only batch stores nothing but still moves the checkpoint', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1, { cursor: 1_003 }), busEvent(2, { cursor: 1_004 }));
    await clock.advance(250);
    await until(async () => (await checkpointCursor(store)) === cursorOf(4), 'the position of the duplicates');
    w.abort();
    const result = resultOf(await settledOf(done));

    assert.equal(result.delivered, 2);
    assert.equal(result.stored, 0);
    assert.deepEqual(w.rows(), []);
    assert.equal((await readStored(store)).length, 2);
  });
});

const lastEventOf = async (store: EventStore) => (await store.checkpoint())?.lastEvent;

const lastEventNaming = (n: number) => ({ createdDate: busEvent(n).createdDate, uuid: uuidOf(n) });

for (const [label, batches] of [
  ['one batch', [[busEvent(1), busEvent(2), busEvent(10, { cursor: 1_020 }), busEvent(11, { cursor: 1_021 })]]],
  [
    'two batches',
    [
      [busEvent(1), busEvent(2)],
      [busEvent(10, { cursor: 1_020 }), busEvent(11, { cursor: 1_021 })]
    ]
  ]
] as const) {
  test(`new older events, then stored newer ones in ${label}, leave lastEvent at the newest stored event`, async () => {
    await withProject(async root => {
      const store = openStore(root);
      await seedCheckpoint(store, [busEvent(10), busEvent(11)]);
      const { clock, transport, deps, hub } = setup(store);
      const w = watcher({ follow: true });

      const done = hub.watch(store.location, w.watcher, deps);
      const retained = await transport.opened(0);
      retained.subscribed();
      for (const batch of batches) {
        retained.events(...batch);
        await clock.advance(250);
        await until(
          async () => (await checkpointCursor(store)) === batch[batch.length - 1]!.cursor,
          'the checkpoint at the end of the batch'
        );
      }

      assert.deepEqual(await lastEventOf(store), lastEventNaming(11));
      w.abort();
      assert.equal(resultOf(await settledOf(done)).stored, 2, 'the two older events');
    });
  });
}

test('a late older event does not move lastEvent back', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(10), busEvent(11)]);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1, { cursor: 1_012 }));
    await clock.advance(250);
    await until(async () => (await checkpointCursor(store)) === cursorOf(12), 'the checkpoint at the late event');

    assert.deepEqual(await lastEventOf(store), lastEventNaming(11));
    w.abort();
    await settledOf(done);
  });
});

// ---------------------------------------------------------------------------------------------
// clean end and time bound

test('the clean end of a live run that stored nothing re-sends the stored position, with the coverage it proved', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
    const seeded = await store.checkpoint();
    await tick();
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: false });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    await clock.advance(120_000);
    const result = resultOf(await settledOf(done));

    assert.equal(result.outcome, 'timeLimit');
    const after = await store.checkpoint();
    assert.ok(after && seeded && after.updatedAt > seeded.updatedAt, 'updatedAt moved');
    assert.ok(
      after.coveredUntil && seeded.coveredUntil && after.coveredUntil >= seeded.coveredUntil,
      'coverage did not go back'
    );
    assert.ok(after.coveredUntil <= clock.now().toISOString(), 'and claims no time after the end');
    assert.deepEqual(
      { ...after, updatedAt: '', writer: '', coveredUntil: '' },
      { ...seeded, updatedAt: '', writer: '', coveredUntil: '' },
      'and nothing else did'
    );
  });
});

test("a run of another org never re-sends that org's position", async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)], { orgId: '00D000000000009AAA' });
    const advanced: string[] = [];
    const guarded = instrumentStore(store, { advanced: cursor => void advanced.push(cursor) });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: false });

    const done = hub.watch(guarded.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    await clock.advance(120_000);

    assert.equal(resultOf(await settledOf(done)).outcome, 'timeLimit');
    assert.deepEqual(advanced, []);
  });
});

test('a flush followed by a clean end re-sends that flush, not the checkpoint read at start', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
    const advanced: string[] = [];
    const guarded = instrumentStore(store, { advanced: cursor => void advanced.push(cursor) });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: false });

    const done = hub.watch(guarded.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(3));
    await clock.advance(250);
    await until(async () => (await checkpointCursor(store)) === cursorOf(3), 'the flush');
    await clock.advance(120_000);
    assert.equal(resultOf(await settledOf(done)).outcome, 'timeLimit');

    assert.deepEqual(advanced, [cursorOf(3), cursorOf(3)]);
    const final = await store.checkpoint();
    assert.equal(final?.lastEvent.uuid, uuidOf(3));
  });
});

test('a run without follow ends timeLimit at its bound while events keep arriving, and so does one that never saw the acknowledgement', async () => {
  await withProject(async root => {
    const store = openStore(root);
    await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
    const clock = new ManualClock(Date.now() + 24 * HOUR);
    const busy = setup(store, { clock });
    const w = watcher({ follow: false });

    const done = busy.hub.watch(store.location, w.watcher, busy.deps);
    const attempt = await busy.transport.opened(0);
    attempt.subscribed();
    for (let n = 3; n < 3 + 23; n += 1) {
      attempt.events(busEvent(n));
      await clock.advance(5_000);
    }
    await clock.advance(5_000);
    assert.equal(resultOf(await settledOf(done)).outcome, 'timeLimit');

    const silent = setup(store, { clock: new ManualClock() });
    const w2 = watcher({ follow: false });
    const done2 = silent.hub.watch(store.location, w2.watcher, silent.deps);
    await silent.transport.opened(0);
    await silent.clock.advance(120_000);
    assert.equal(resultOf(await settledOf(done2)).outcome, 'timeLimit');
  });
});

// ---------------------------------------------------------------------------------------------
// budget, queue bound, faults

test('a run that spends its budget flushes what it received, stops with outcome budget, and resumes next time', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store, { allowance: { remaining: 1_000, max: 10_000 } });
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(...Array.from({ length: 300 }, (_, index) => busEvent(index + 1)));
    await clock.advance(1);
    assert.ok(!transport.attempts[0]!.aborted, '300 of 500 is within budget');
    attempt.events(...Array.from({ length: 300 }, (_, index) => busEvent(index + 301)));
    const result = resultOf(await within(settledOf(done), 'the run to stop at its budget'));

    assert.equal(result.outcome, 'budget');
    assert.equal(result.delivered, 600, 'the budget is checked when a response lands, so it can be exceeded by one');
    assert.equal(result.stored, 600);
    assert.equal(await checkpointCursor(store), cursorOf(600));
    assert.equal(attempt.aborted, true);
    assert.deepEqual(w.updates[w.updates.length - 1]!.capture, { state: 'stopped', outcome: 'budget' });
    assert.equal(w.updates[w.updates.length - 1]!.allowance?.budget, 500);
  });
});

for (const [label, remaining] of [
  ['nothing', 0],
  ['one delivery', 1]
] as const) {
  test(`an allowance of ${label} left gives a budget of zero: the run ends budget before it opens a transport`, async () => {
    await withProject(async root => {
      const store = openStore(root);
      await seedCheckpoint(store, [busEvent(1), busEvent(2)]);
      const { transport, deps, hub } = setup(store, { allowance: { remaining, max: 10_000 } });
      const w = watcher({ follow: true });

      const result = resultOf(await within(settledOf(hub.watch(store.location, w.watcher, deps)), 'the budget stop'));

      assert.equal(result.outcome, 'budget');
      assert.deepEqual(result.allowance, { remaining, max: 10_000, budget: 0 });
      assert.equal(transport.attempts.length, 0, 'no subscription is opened, so Salesforce delivers nothing');
      assert.equal(result.delivered, 0);
      assert.equal(result.stored, 0);
      assert.deepEqual(result.newGaps, []);
      assert.equal(await checkpointCursor(store), cursorOf(2));
      const last = w.updates[w.updates.length - 1]!;
      assert.deepEqual(last.capture, { state: 'stopped', outcome: 'budget' });
      assert.equal(last.allowance?.budget, 0);
      await openWriter(store);
    });
  });
}

test('a run without follow and a budget of zero ends budget at once and reports one start and one end', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { transport, deps, hub } = setup(store, { allowance: { remaining: 1, max: 10_000 } });
    const w = watcher({ follow: false });

    const result = resultOf(await within(settledOf(hub.watch(store.location, w.watcher, deps)), 'the budget stop'));

    assert.equal(result.outcome, 'budget');
    assert.equal(transport.attempts.length, 0);
    assert.deepEqual(
      deps.calls.runEvents.map(event => event.type),
      ['start', 'end']
    );
  });
});

test('a response of 2,600 events, the largest measured on a real org, is stored without a reconnect', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const first = await transport.opened(0);
    first.subscribed();
    const count = 2_600;
    first.events(...Array.from({ length: count }, (_, index) => busEvent(index + 1, { bytes: 5_600 })));

    await until(async () => (await checkpointCursor(store)) === cursorOf(count), 'the checkpoint at the response tail');
    assert.equal(first.aborted, false, 'a response under the byte bound never stops the transport');
    assert.equal(
      w.updates.some(update => update.capture.state === 'reconnecting'),
      false
    );
    assert.equal((await readStored(store)).length, count);
    w.abort();
    assert.equal(resultOf(await settledOf(done)).delivered, count);
  });
});

test('a response past the queue byte bound aborts the transport, commits everything, and resubscribes to new events behind a gap', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const first = await transport.opened(0);
    first.subscribed();
    const megabytes = 16 * 1024 * 1024;
    first.events(
      busEvent(1, { bytes: megabytes }),
      busEvent(2, { bytes: megabytes }),
      busEvent(3, { bytes: megabytes })
    );
    await until(() => w.updates.some(update => update.capture.state === 'reconnecting'), 'the reconnect');
    await clock.advance(1_000);
    const second = await transport.opened(1);
    second.subscribed();
    await until(() => gapsOnScreen(w).length === 1, 'the gap to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), [['notCapturing', busEvent(3).createdDate, undefined]]);
    w.abort();
    assert.equal(resultOf(await settledOf(done)).stored, 3);
  });
});

const rebuild = async (w: ReturnType<typeof watcher>, attempt: number, backoffMs: number, clock: ManualClock) => {
  await until(
    () => w.updates.some(update => update.capture.state === 'reconnecting' && update.capture.attempt === attempt),
    `reconnecting attempt ${attempt}`
  );
  await clock.advance(backoffMs);
};

test('an auth rejection rebuilds the connection with backoff and fails after three rebuilds without a subscribed', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const settled = settledOf(hub.watch(store.location, w.watcher, deps));
    for (const [index, backoff] of [1_000, 2_000, 5_000].entries()) {
      const attempt = await transport.opened(index);
      attempt.fail({ kind: 'authRejected' });
      await rebuild(w, index + 1, backoff, clock);
    }
    const last = await transport.opened(3);
    assert.deepEqual(
      w.updates.filter(update => update.capture.state === 'reconnecting').map(update => update.capture),
      [1, 2, 3].map(attempt => ({ state: 'reconnecting', attempt, cause: 'auth' }))
    );
    last.fail({ kind: 'authRejected' });

    const error = errorOf(await settled);
    assert.equal(error.code, 'CUSTOM_LOG_CAPTURE_FAILED');
    assert.match(error.message, /credentials/);
    assert.deepEqual(
      deps.calls.connects,
      [{ fresh: false }, { fresh: true }, { fresh: true }, { fresh: true }],
      'each rebuild evicts the cached connection'
    );
  });
});

test('a subscribed between auth rejections resets the rebuild count', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const reconnects = () => w.updates.filter(update => update.capture.state === 'reconnecting').length;
    for (let index = 0; index < 5; index += 1) {
      const attempt = await transport.opened(index);
      attempt.subscribed();
      attempt.fail({ kind: 'authRejected' });
      await until(() => reconnects() === index + 1, `reconnect ${index + 1}`);
      await clock.advance(1_000);
      await until(() => transport.attempts.length === index + 2, 'the next attempt');
    }
    assert.notEqual(w.updates[w.updates.length - 1]!.capture.state, 'failed');
    w.abort();
    assert.equal(resultOf(await settledOf(done)).outcome, 'aborted');
    assert.equal(deps.calls.connects.filter(call => call.fresh).length, 5);
  });
});

type TerminalFailure = Exclude<TransportFailure, { kind: 'authRejected' }>;

const terminal: [string, TerminalFailure, string][] = [
  ['forbidden', { kind: 'forbidden', message: '403::Restricted channel' }, 'CUSTOM_LOG_SUBSCRIBE_FORBIDDEN'],
  [
    'clientLimit',
    { kind: 'clientLimit', message: '403::Organization concurrent user limit exceeded' },
    'CUSTOM_LOG_CLIENT_LIMIT'
  ],
  [
    'deliveryLimit',
    { kind: 'deliveryLimit', message: '403::Organization total events daily limit exceeded' },
    'CUSTOM_LOG_DELIVERY_LIMIT'
  ],
  ['other', { kind: 'other', message: 'socket hang up' }, 'CUSTOM_LOG_CAPTURE_FAILED']
];

for (const [label, failure, code] of terminal) {
  test(`a ${label} failure ends the run with ${code} after storing what it received`, async () => {
    await withProject(async root => {
      const store = openStore(root);
      const { transport, deps, hub } = setup(store);
      const w = watcher({ follow: true });

      const settled = settledOf(hub.watch(store.location, w.watcher, deps));
      const attempt = await transport.opened(0);
      attempt.subscribed();
      attempt.events(busEvent(1));
      attempt.fail(failure);

      const error = errorOf(await settled);
      assert.equal(error.code, code);
      assert.ok(error.message.includes(failure.message), 'the message carries what Salesforce said');
      assert.equal(await checkpointCursor(store), cursorOf(1), 'the event that arrived before the failure is on disk');
      assert.deepEqual(w.updates[w.updates.length - 1]!.capture, { state: 'failed', code, message: error.message });
      await openWriter(store);
    });
  });
}

test('a failed append ends the run with the store error and gives the lease back', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const guarded = instrumentStore(store, {
      append: () => {
        throw customLogError('CUSTOM_LOG_STORE_UNAVAILABLE', 'Appending to the day file failed.');
      }
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const settled = settledOf(hub.watch(guarded.location, w.watcher, deps));
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    await clock.advance(250);

    assert.equal(errorOf(await settled).code, 'CUSTOM_LOG_STORE_UNAVAILABLE');
    assert.equal(await checkpointCursor(store), undefined, 'a batch that was not stored is not checkpointed');
    await openWriter(store);
  });
});

test('a connect failure rejects with that error, reports failed, and subscribes nothing', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const refusal = new AlvError('ORG_NOT_FOUND', 'No authorized org matches dev@example.com.');
    const { transport, deps, hub } = setup(store, {
      connect: async () => {
        throw refusal;
      }
    });
    const w = watcher({ follow: true });

    const settled = await settledOf(hub.watch(store.location, w.watcher, deps));

    assert.equal(errorOf(settled), refusal);
    assert.equal(transport.attempts.length, 0);
    assert.equal(w.updates[w.updates.length - 1]!.capture.state, 'failed');
    assert.deepEqual(
      deps.calls.runEvents.map(event => (event.type === 'end' ? [event.outcome, event.code] : event.from)),
      ['none', ['failed', 'ORG_NOT_FOUND']]
    );
    await openWriter(store);
  });
});

test('a run without follow whose time limit runs out during the connect ends timeLimit and reports no allowance', async () => {
  await withProject(async root => {
    const store = openStore(root);
    let connecting = false;
    const { clock, deps, hub } = setup(store, {
      connect: ({ signal }) =>
        new Promise((_resolve, reject) => {
          connecting = true;
          signal.addEventListener('abort', () => reject(new AlvError('ABORTED', 'The connect was aborted.')), {
            once: true
          });
        })
    });
    const w = watcher({ follow: false, maxDurationMs: 1_000 });

    const done = hub.watch(store.location, w.watcher, deps);
    await until(() => connecting, 'the connect to start');
    await clock.advance(1_000);
    const result = resultOf(await settledOf(done));

    assert.equal(result.outcome, 'timeLimit');
    assert.equal(result.allowance, undefined);
    assert.equal(deps.calls.allowances, 0, 'the run never reached /limits');
  });
});

test('a transport that drops and resubscribes reports reconnecting and live, and counts the reconnect', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    await clock.advance(15_000);
    attempt.emit({ type: 'down' });
    attempt.emit({ type: 'up' });
    attempt.subscribed();
    await until(() => w.states().length === 4, 'the resubscribe to reach the watcher');
    w.abort();
    const result = resultOf(await settledOf(done));

    assert.equal(result.outcome, 'aborted');
    assert.deepEqual(w.states(), ['connecting', 'live', 'reconnecting', 'live']);
    const end = deps.calls.runEvents.find(event => event.type === 'end');
    assert.ok(end?.type === 'end');
    assert.equal(end.reconnects, 1);
  });
});

test('a delivery the transport could not read becomes a gap between its neighbours, written before the checkpoint passes it', async () => {
  await withProject(async root => {
    const store = openStore(root);
    let atPass: Awaited<ReturnType<EventStore['coverage']>> | undefined;
    const guarded = instrumentStore(store, {
      advance: async cursor => {
        if (cursor === cursorOf(3)) atPass ??= await store.coverage();
      }
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(busEvent(1));
    attempt.emit({ type: 'malformed' });
    attempt.events(busEvent(3));
    await clock.advance(250);
    await until(
      async () => (await checkpointCursor(store)) === cursorOf(3),
      'the checkpoint past the unreadable delivery'
    );
    w.abort();
    const result = resultOf(await settledOf(done));

    assert.deepEqual(
      atPass?.state === 'captured' ? atPass.gaps.map(gap => [gap.reason, gap.after, gap.before]) : atPass,
      [['malformedEvent', busEvent(1).createdDate, undefined]],
      'the gap was open on disk when the checkpoint moved to the event after it'
    );
    assert.equal(result.delivered, 3, 'the unreadable delivery still cost an allowance unit');
    assert.equal(result.stored, 2);
    assert.deepEqual(
      result.newGaps.map(gap => [gap.reason, gap.after]),
      [['malformedEvent', busEvent(1).createdDate]]
    );
    assert.deepEqual(
      result.store.state === 'captured' ? result.store.gaps.map(gap => [gap.reason, gap.after, gap.before]) : [],
      [['malformedEvent', busEvent(1).createdDate, busEvent(3).createdDate]],
      'the next stored event closes the gap'
    );
    assert.deepEqual((await readStored(store)).map(event => event.createdDate).sort(), [
      busEvent(1).createdDate,
      busEvent(3).createdDate
    ]);
    const end = deps.calls.runEvents.find(event => event.type === 'end');
    assert.ok(end?.type === 'end');
    assert.deepEqual([end.delivered, end.stored, end.gaps, end.dropped], [3, 2, 1, 1]);
  });
});

test('an event delivered after an unreadable one waits for its gap even when a full batch is already scheduled', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const after = busEvent(FLUSH_MAX + 2);
    const advanced: string[] = [];
    let atPass: Awaited<ReturnType<EventStore['coverage']>> | undefined;
    const guarded = instrumentStore(store, {
      advance: async cursor => {
        if (cursor === after.cursor) atPass ??= await store.coverage();
      },
      advanced: cursor => void advanced.push(cursor)
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const attempt = await transport.opened(0);
    attempt.subscribed();
    attempt.events(...Array.from({ length: FLUSH_MAX }, (_, index) => busEvent(index + 1)));
    attempt.emit({ type: 'malformed' });
    attempt.events(after);
    await clock.advance(250);
    await until(() => advanced.includes(after.cursor), 'the checkpoint at the event after the gap');
    w.abort();
    const result = resultOf(await settledOf(done));

    assert.deepEqual(
      advanced,
      [cursorOf(FLUSH_MAX), after.cursor, after.cursor],
      'the checkpoint only moves forward; the clean end re-sends the last flush'
    );
    assert.deepEqual(
      atPass?.state === 'captured' ? atPass.gaps.map(gap => [gap.reason, gap.after, gap.before]) : atPass,
      [['malformedEvent', busEvent(FLUSH_MAX).createdDate, undefined]],
      'the gap was on disk when the checkpoint passed it'
    );
    assert.deepEqual(
      result.store.state === 'captured' ? result.store.gaps.map(gap => gap.before) : [],
      [after.createdDate],
      'the event after the gap closes it'
    );
  });
});

test('bytes waiting behind a held write still count toward the queue bound', async () => {
  await withProject(async root => {
    const store = openStore(root);
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let appends = 0;
    const guarded = instrumentStore(store, {
      append: async () => {
        if (appends++ === 0) await gate;
      }
    });
    const { clock, transport, deps, hub } = setup(guarded);
    const w = watcher({ follow: true });

    const done = hub.watch(store.location, w.watcher, deps);
    const first = await transport.opened(0);
    first.subscribed();
    first.events(busEvent(1));
    await clock.advance(250);
    await until(() => appends === 1, 'the first write to hold');
    const megabytes = 20 * 1024 * 1024;
    first.events(busEvent(2, { bytes: megabytes }));
    await clock.advance(250);
    await tick();
    first.events(busEvent(3, { bytes: megabytes }));
    await until(() => first.aborted, 'the queue bound to abort the transport while the write is held');

    release();
    await until(() => w.updates.some(update => update.capture.state === 'reconnecting'), 'the reconnect');
    await clock.advance(1_000);
    const second = await transport.opened(1);
    second.subscribed();
    await until(() => gapsOnScreen(w).length === 1, 'the gap to reach the watcher');
    assert.deepEqual(gapsOnScreen(w), [['notCapturing', busEvent(3).createdDate, undefined]]);
    w.abort();
    assert.equal(resultOf(await settledOf(done)).stored, 3);
  });
});

test('an unreadable delivery that nothing follows leaves its gap open and the checkpoint before it, and the next run keeps that one gap until an event closes it', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const { clock, transport, deps, hub } = setup(store);
    const first = watcher({ follow: true });

    const firstDone = hub.watch(store.location, first.watcher, deps);
    const firstAttempt = await transport.opened(0);
    firstAttempt.subscribed();
    firstAttempt.events(busEvent(1));
    firstAttempt.emit({ type: 'malformed' });
    await until(async () => (await store.coverage()).state === 'captured', 'the first flush');
    first.abort();
    const firstResult = resultOf(await settledOf(firstDone));

    assert.equal(await checkpointCursor(store), cursorOf(1), 'the checkpoint stays before the unreadable delivery');
    assert.deepEqual(
      firstResult.newGaps.map(gap => [gap.reason, gap.after]),
      [['malformedEvent', busEvent(1).createdDate]]
    );
    assert.deepEqual(
      firstResult.store.state === 'captured' ? firstResult.store.gaps.map(gap => gap.before) : [],
      [undefined],
      'nothing newer has arrived, so the gap is open'
    );

    const second = watcher({ follow: true });
    const secondDone = hub.watch(store.location, second.watcher, deps);
    const secondAttempt = await transport.opened(1);
    secondAttempt.subscribed();
    secondAttempt.emit({ type: 'malformed' });
    secondAttempt.events(busEvent(3));
    await clock.advance(250);
    await until(async () => (await checkpointCursor(store)) === cursorOf(3), 'the checkpoint at the next event');
    second.abort();
    const secondResult = resultOf(await settledOf(secondDone));

    assert.deepEqual(secondResult.newGaps, [], 'a gap that is still open is not opened again');
    assert.deepEqual(
      secondResult.store.state === 'captured' ? secondResult.store.gaps.map(gap => [gap.after, gap.before]) : [],
      [[busEvent(1).createdDate, busEvent(3).createdDate]]
    );
  });
});

test('the channel the run subscribes comes from the resolved source, so the adapter never builds it', async () => {
  await withProject(async root => {
    const store = openStore(root);
    const seen: string[] = [];
    const transport = fakeTransport();
    const open = transport.transport.open.bind(transport.transport);
    transport.transport.open = params => {
      seen.push(params.channel);
      return open(params);
    };
    const { deps, hub } = setup(store, { transport });
    const w = watcher({ follow: true });
    const done = hub.watch(store.location, w.watcher, deps);
    await transport.opened(0);
    assert.deepEqual(seen, [CHANNEL]);
    w.abort();
    resultOf(await settledOf(done));
  });
});
