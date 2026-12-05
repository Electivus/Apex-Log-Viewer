import assert from 'node:assert/strict';
import proxyquire from 'proxyquire';

import {
  WEBVIEW_SESSION_MAX_RETRIES,
  WEBVIEW_SESSION_MOUNT_DELAY_MS,
  WEBVIEW_SESSION_RETRY_DELAY_MS
} from '../../provider/webviewSession';
import { FakeHost, formatLocalized, vscodeStub } from '../customLogsTestSupport';
import { FakeClock, createWebviewSessionForTest, settle } from '../webviewSessionTestSupport';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

const ORG = 'tail-user@example.com';
const OLD_LOG = '07L000000000001AAA';
const NEW_LOG = '07L000000000002AAA';
const UNREADABLE_LOG = '07L000000000003AAA';

type Message = { type: string } & Record<string, unknown>;
type LinesMessage = { type: 'tailData' | 'tailSnapshot'; streamId: string; firstSeq: number; lines: string[] };

/** A webview host whose transport can go down: a refused message never reaches the view. */
class FlakyHost extends FakeHost {
  transportUp = true;
  readonly accepted: Message[] = [];

  constructor() {
    super();
    const record = this.webview.postMessage;
    this.webview.postMessage = async (message: Message) => {
      await record(message);
      if (this.transportUp) {
        this.accepted.push(message);
      }
      return this.transportUp;
    };
  }

  /** Lines messages the view accepted from `from` on, in order. */
  acceptedLines(from = 0): LinesMessage[] {
    return this.accepted
      .slice(from)
      .filter(
        (message): message is Message & LinesMessage => message.type === 'tailData' || message.type === 'tailSnapshot'
      );
  }
}

async function openRunningTail() {
  const clock = new FakeClock();
  const noEvent = () => ({ dispose: () => undefined });
  const quiet = { logInfo: () => undefined, logWarn: () => undefined, logError: () => undefined };
  const localize = {
    localize: (_key: string, message: string, ...args: Array<string | number>) => formatLocalized(message, ...args)
  };
  let streamLog: ((message: Record<string, unknown>) => void) | undefined;
  const runtimeClient = {
    orgList: async () => [{ username: ORG, isDefaultUsername: true }],
    getOrgAuth: async () => ({ username: ORG, instanceUrl: 'https://example.my.salesforce.com' }),
    logsList: async () => [],
    readApexLog: async ({ logId }: { logId: string }) => {
      if (logId === UNREADABLE_LOG) {
        throw new Error('the log body could not be read');
      }
      return { body: `12:00:00.0|USER_DEBUG|[1]|DEBUG|from ${logId}\n12:00:01.0|CODE_UNIT_FINISHED|${logId}` };
    }
  };
  const tailServiceModule = proxyquireStrict('../../host/utils/tailService', {
    './logger': quiet,
    './localize': localize,
    './workspace': { getWorkspaceRoot: () => undefined },
    '../salesforce/http': { getEffectiveApiVersion: () => '64.0' },
    '../salesforce/traceflags': { ensureUserTraceFlag: async () => false },
    '../salesforce/streaming': {
      createConnectionFromAuth: async (_auth: unknown, version: string) => ({
        version,
        tooling: { query: async () => ({ records: [] }) }
      }),
      createLoggingStreamingClient: async (
        _connection: unknown,
        processor: (message: Record<string, unknown>) => void
      ) => {
        streamLog = processor;
        return {
          handshake: async () => undefined,
          replay: () => undefined,
          subscribeAndAwaitAck: async () => undefined,
          disconnect: () => undefined
        };
      }
    },
    '../../runtime/runtimeClient': { runtimeClient }
  }) as typeof import('../../host/utils/tailService');

  const { SfLogTailViewProvider } = proxyquireStrict('../../provider/SfLogTailViewProvider', {
    vscode: {
      ...vscodeStub,
      workspace: { onDidChangeConfiguration: noEvent },
      window: { ...vscodeStub.window, state: { active: true }, onDidChangeWindowState: noEvent }
    },
    '../host/utils/localize': localize,
    '../host/salesforce/traceflags': {
      listDebugLevels: async () => ['ALV_E2E'],
      getActiveUserDebugLevel: async () => undefined,
      ensureDefaultTailDebugLevel: async () => 'ALV_E2E'
    },
    '../host/utils/logger': quiet,
    '../host/utils/responsiveness': { recordInboundMessage: () => undefined },
    '../shared/telemetry': { safeSendEvent: () => undefined },
    '../shared/telemetryErrorCodes': { getTelemetryErrorCode: () => 'TEST' },
    '../host/utils/replayDebugger': { ensureReplayDebuggerAvailable: async () => true },
    '../host/utils/webviewHtml': { buildWebviewHtml: () => '<html></html>' },
    '../host/utils/tailService': tailServiceModule,
    '../host/utils/config': {
      getNumberConfig: (_key: string, fallback: number) => fallback,
      affectsConfiguration: () => false
    },
    '../panel/LogViewerPanel': { LogViewerPanel: {} },
    '../panel/DebugFlagsPanel': { DebugFlagsPanel: {} },
    '../runtime/runtimeClient': { runtimeClient },
    './webviewHost': { createWebviewViewHost: (view: unknown) => view },
    './webviewSession': { createWebviewSession: (options: never) => createWebviewSessionForTest(options, clock) }
  }) as typeof import('../../provider/SfLogTailViewProvider');

  const provider = new SfLogTailViewProvider({ extensionUri: {} } as never);
  const host = new FlakyHost();
  provider.resolveWebviewView(host as never);
  await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
  await host.emit({ type: 'ready', mountSequence: 1 });
  await host.emit({ type: 'tailStart', debugLevel: 'ALV_E2E' });
  assert.equal(host.last('tailStatus')?.running, true, 'Tail is running');
  const streamNewLog = async (logId: string) => {
    assert.ok(streamLog, 'Tail subscribed to the log stream');
    streamLog({ sobject: { Id: logId } });
    await settle();
  };
  return { clock, host, provider, streamNewLog };
}

type RunningTail = Awaited<ReturnType<typeof openRunningTail>>;

const ALL_RETRIES_MS = WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1);

/** Shows the old log, then lets the Clear and all its retries fail. Returns where the view's messages resume. */
async function loseClear({ clock, host, streamNewLog }: RunningTail): Promise<number> {
  await streamNewLog(OLD_LOG);
  assert.ok(
    host.acceptedLines().some(message => message.lines.some(line => line.includes(OLD_LOG))),
    'the first log reached the view'
  );
  host.transportUp = false;
  const attempted = host.posted.length;
  await host.emit({ type: 'tailClear' });
  await clock.advanceBy(ALL_RETRIES_MS);
  assert.ok(host.posted.length - attempted > WEBVIEW_SESSION_MAX_RETRIES, 'the Clear and every retry were refused');
  return host.accepted.length;
}

/** The invariant: after the Clear was missed, the first lines the view accepts are a whole snapshot. */
function assertSnapshotFirst(host: RunningTail['host'], from: number): void {
  const first = host.acceptedLines(from)[0];
  assert.notEqual(first?.type, 'tailData', 'no live batch reached the view on top of the cleared rows');
}

/** The rows the view shows after the messages it accepted: a snapshot replaces them, a contiguous batch appends. */
function viewRows(host: RunningTail['host']): string[] {
  let rows: string[] = [];
  let end = 0;
  for (const message of host.acceptedLines()) {
    if (message.type === 'tailSnapshot') {
      rows = [...message.lines];
    } else if (message.firstSeq === end) {
      rows.push(...message.lines);
    } else {
      continue;
    }
    end = message.firstSeq + message.lines.length;
  }
  return rows;
}

function assertRecovered(host: RunningTail['host'], logs: readonly string[]): void {
  const rows = viewRows(host);
  for (const logId of logs) {
    assert.ok(
      rows.some(line => line.includes(logId)),
      `the view has ${logId}`
    );
  }
  assert.ok(!rows.some(line => line.includes(OLD_LOG)), 'and none of the cleared log');
}

/** Deterministic pseudo-random numbers, so a failing order can be replayed from its seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

suite('Tail Clear while delivery is down', () => {
  test('a missed Clear does not leave pre-Clear rows once delivery recovers', async () => {
    const tail = await openRunningTail();
    const from = await loseClear(tail);

    tail.host.transportUp = true;
    await tail.streamNewLog(NEW_LOG);
    await tail.clock.advanceBy(ALL_RETRIES_MS);

    assertSnapshotFirst(tail.host, from);
    assertRecovered(tail.host, [NEW_LOG]);
    assert.equal(tail.host.acceptedLines(from).at(-1)?.type, 'tailSnapshot');
    tail.provider.dispose();
  });

  for (const logs of [
    [UNREADABLE_LOG, NEW_LOG],
    [UNREADABLE_LOG, NEW_LOG, '07L000000000004AAA']
  ]) {
    test(`${logs.length} logs arriving together after the retries ran out wait for the snapshot`, async () => {
      const tail = await openRunningTail();
      const from = await loseClear(tail);

      tail.host.transportUp = true;
      await Promise.all(logs.map(logId => tail.streamNewLog(logId)));
      await tail.clock.advanceBy(ALL_RETRIES_MS);

      assertSnapshotFirst(tail.host, from);
      assertRecovered(tail.host, logs.slice(1));
      tail.provider.dispose();
    });
  }

  test('in any order of logs and the transport coming back, no live batch reaches the view before the snapshot', async () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const tail = await openRunningTail();
      const from = await loseClear(tail);
      const logs = Array.from({ length: 1 + Math.floor(next() * 4) }, (_, index) => `07L0000000001${index}0AAA`);
      const upAt = Math.floor(next() * (logs.length + 1));
      const pending: Promise<void>[] = [];
      let deliveredAfterUp = false;
      // One step per log, then a last one, so the transport may also come back after every log was sent.
      for (const [step, logId] of [...logs, undefined].entries()) {
        if (step === upAt) {
          tail.host.transportUp = true;
        }
        if (logId !== undefined) {
          deliveredAfterUp ||= tail.host.transportUp;
          pending.push(tail.streamNewLog(logId));
        }
        const wait = next();
        if (wait < 0.3) {
          await tail.clock.flushMicrotasks();
        } else if (wait < 0.7) {
          await tail.clock.advanceBy(Math.floor(next() * ALL_RETRIES_MS));
        }
      }
      await Promise.all(pending);
      await tail.clock.advanceBy(ALL_RETRIES_MS);

      assertSnapshotFirst(tail.host, from);
      if (deliveredAfterUp) {
        assertRecovered(tail.host, logs);
      }
      tail.provider.dispose();
    }
  });

  test('the new log reaches the view when its batch also clears an error shown before the outage', async () => {
    const tail = await openRunningTail();
    await tail.streamNewLog(UNREADABLE_LOG);
    assert.equal(
      tail.host.accepted.filter(message => message.type === 'error').at(-1)?.message,
      'the log body could not be read'
    );
    const from = await loseClear(tail);

    tail.host.transportUp = true;
    await tail.streamNewLog(NEW_LOG);
    await tail.clock.advanceBy(ALL_RETRIES_MS);

    assertSnapshotFirst(tail.host, from);
    assertRecovered(tail.host, [NEW_LOG]);
    assert.equal(
      tail.host.accepted.filter(message => message.type === 'error').at(-1)?.message,
      undefined,
      'the error is gone'
    );
    tail.provider.dispose();
  });

  test('during a long outage each log costs one refused message, not a snapshot', async () => {
    const tail = await openRunningTail();
    await loseClear(tail);
    for (const burst of [false, true]) {
      const attempted = tail.host.posted.length;
      for (let index = 0; index < 10; index += 1) {
        const delivery = tail.streamNewLog(`07L0000000002${index}${burst ? 1 : 0}AAA`);
        if (!burst) {
          await delivery;
          await tail.clock.advanceBy(ALL_RETRIES_MS);
        }
      }
      await tail.clock.advanceBy(ALL_RETRIES_MS);
      assert.ok(
        tail.host.posted.length - attempted <= 10,
        `${tail.host.posted.length - attempted} messages for 10 logs`
      );
    }
    tail.provider.dispose();
  });

  test('an uninterrupted append reaches the view as one contiguous batch', async () => {
    const { clock, host, provider, streamNewLog } = await openRunningTail();
    await streamNewLog(OLD_LOG);
    const before = host.accepted.length;
    await streamNewLog(NEW_LOG);
    await clock.advanceBy(ALL_RETRIES_MS);

    const after = host.accepted.slice(before);
    assert.deepEqual(
      after.map(message => message.type),
      ['tailData'],
      'only the new log was delivered, with no replay'
    );
    provider.dispose();
  });
});
