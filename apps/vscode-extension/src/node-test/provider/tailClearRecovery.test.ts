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

  acceptedLines(): LinesMessage[] {
    return this.accepted.filter(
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

suite('Tail Clear while delivery is down', () => {
  test('a missed Clear does not leave pre-Clear rows once delivery recovers', async () => {
    const { clock, host, provider, streamNewLog } = await openRunningTail();
    await streamNewLog(OLD_LOG);
    const [oldLog] = host.acceptedLines().filter(message => message.lines.some(line => line.includes(OLD_LOG)));
    assert.ok(oldLog, 'the first log reached the view');
    const clearPoint = oldLog.firstSeq + oldLog.lines.length;

    host.transportUp = false;
    await host.emit({ type: 'tailClear' });
    await clock.advanceBy(WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1));
    assert.ok(
      host.ofType('tailSnapshot').length > WEBVIEW_SESSION_MAX_RETRIES,
      'the Clear and every replay attempt were refused'
    );

    host.transportUp = true;
    const recoveredFrom = host.accepted.length;
    await streamNewLog(NEW_LOG);
    await clock.advanceBy(WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1));

    assert.deepEqual(
      host.accepted.slice(recoveredFrom).filter(message => message.type === 'tailData'),
      [],
      'no live batch reached the view on top of the cleared rows'
    );
    const last = host.acceptedLines().at(-1);
    assert.equal(last?.type, 'tailSnapshot', 'the view was brought back to the authoritative buffer');
    assert.equal(last?.firstSeq, clearPoint, 'the authoritative buffer starts at the Clear');
    assert.ok(
      last?.lines.some(line => line.includes(NEW_LOG)) && !last?.lines.some(line => line.includes(OLD_LOG)),
      'it holds the new log and none of the cleared one'
    );
    provider.dispose();
  });

  test('the new log reaches the view when its batch also clears an error shown before the outage', async () => {
    const { clock, host, provider, streamNewLog } = await openRunningTail();
    await streamNewLog(OLD_LOG);
    await streamNewLog(UNREADABLE_LOG);
    assert.equal(
      host.accepted.filter(message => message.type === 'error').at(-1)?.message,
      'the log body could not be read'
    );

    host.transportUp = false;
    await host.emit({ type: 'tailClear' });
    await clock.advanceBy(WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1));
    host.transportUp = true;
    await streamNewLog(NEW_LOG);
    await clock.advanceBy(WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1));

    const last = host.acceptedLines().at(-1);
    assert.ok(
      last?.lines.some(line => line.includes(NEW_LOG)),
      'the view has the new log'
    );
    assert.ok(!last?.lines.some(line => line.includes(OLD_LOG)), 'and none of the cleared one');
    assert.equal(
      host.accepted.filter(message => message.type === 'error').at(-1)?.message,
      undefined,
      'the error is gone'
    );
    provider.dispose();
  });

  test('an uninterrupted append reaches the view as one contiguous batch', async () => {
    const { clock, host, provider, streamNewLog } = await openRunningTail();
    await streamNewLog(OLD_LOG);
    const before = host.accepted.length;
    await streamNewLog(NEW_LOG);
    await clock.advanceBy(WEBVIEW_SESSION_RETRY_DELAY_MS * (WEBVIEW_SESSION_MAX_RETRIES + 1));

    const after = host.accepted.slice(before);
    assert.deepEqual(
      after.map(message => message.type),
      ['tailData'],
      'only the new log was delivered, with no replay'
    );
    provider.dispose();
  });
});
