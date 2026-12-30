import assert from 'node:assert/strict';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import proxyquire from 'proxyquire';

type Library = typeof import('@vscode/extension-telemetry');
type TelemetryModule = typeof import('../../shared/telemetry');

const load = proxyquire.noCallThru().noPreserveCache();
const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const listen = () => ({ dispose: () => undefined });

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>(settle => (resolve = settle));
  return { promise, resolve };
}

/** The real reporter, on a VS Code API that lets every event through. */
function loadTelemetry() {
  const logger = {
    isUsageEnabled: true,
    isErrorsEnabled: true,
    onDidChangeEnableStates: listen,
    dispose: () => undefined
  };
  const { TelemetryReporter } = load('@vscode/extension-telemetry', {
    vscode: {
      env: { machineId: 'machine', sessionId: 'session', createTelemetryLogger: () => logger },
      EventEmitter: class {
        event = listen;
        fire = () => undefined;
      }
    }
  }) as Library;
  const closed = deferred<void>();
  class ObservedReporter extends TelemetryReporter {
    override async dispose() {
      const result: unknown = await super.dispose();
      closed.resolve();
      return result;
    }
  }
  const telemetry = load('../../shared/telemetry', {
    vscode: { ExtensionMode: { Production: 1, Development: 2, Test: 3 } },
    '@vscode/extension-telemetry': { TelemetryReporter: ObservedReporter },
    '../host/utils/logger': { logWarn: (...args: unknown[]) => assert.fail(args.join(' ')) }
  }) as TelemetryModule;
  return { telemetry, reporterClosed: closed.promise };
}

suite('telemetry disposal', () => {
  const saved = { env: process.env, fetch: globalThis.fetch };

  teardown(() => {
    process.env = saved.env;
    globalThis.fetch = saved.fetch;
  });

  test('sends the queued events and waits for the answer', async () => {
    const sent = deferred<string>();
    const answer = deferred<Response>();
    globalThis.fetch = (_url, init) => {
      assert.ok(typeof init?.body === 'string');
      sent.resolve(init.body);
      return answer.promise;
    };
    process.env = {
      ...saved.env,
      ALV_ENABLE_TEST_TELEMETRY: '1',
      ALV_TEST_TELEMETRY_CONNECTION_STRING:
        'InstrumentationKey=00000000-0000-0000-0000-000000000001;IngestionEndpoint=https://127.0.0.1:9/'
    };
    const { telemetry, reporterClosed } = loadTelemetry();
    telemetry.activateTelemetry({
      extensionMode: 3,
      subscriptions: [],
      extension: { extensionPath: REPO_ROOT, packageJSON: {} }
    } as never);
    telemetry.sendEvent('extension.activate', { outcome: 'ok', hasWorkspace: 'true', hasSalesforceProject: 'true' });
    // The reporter loads its client after it is built.
    await nextTurn();

    let disposed = false;
    const disposal = telemetry.disposeTelemetry().then(() => (disposed = true));
    await reporterClosed;
    await nextTurn();
    assert.equal(disposed, false, 'the last request has no answer yet');
    assert.match(await sent.promise, /extension\.activate/);
    answer.resolve(new Response('{"itemsReceived":1,"itemsAccepted":1,"errors":[]}'));
    await disposal;
  });
});
