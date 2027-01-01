import assert from 'assert/strict';
import * as vscode from 'vscode';
import * as path from 'path';
import proxyquire from 'proxyquire';
import { MAX_TAIL_BUFFER_LINES, TailService } from '../host/utils/tailService';
import { SfLogTailViewProvider } from '../provider/SfLogTailViewProvider';
import {
  __resetApiVersionFallbackStateForTests,
  recordApiVersionFallback,
  setApiVersion
} from '../host/salesforce/apiVersion';
import { DebugFlagsPanel } from '../panel/DebugFlagsPanel';
import { WEBVIEW_SESSION_MOUNT_DELAY_MS } from '../provider/webviewSession';
import type { ExtensionToWebviewMessage } from '../shared/messages';
import { TestClock } from './testClock';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

function loadTailService(stubs?: {
  org?: Record<string, unknown>;
  http?: Record<string, unknown>;
  traceflags?: Record<string, unknown>;
  streaming?: Record<string, unknown>;
  jsforce?: Record<string, unknown>;
  runtime?: Record<string, unknown>;
  logger?: Record<string, unknown>;
}) {
  return proxyquireStrict('../host/utils/tailService', {
    ...(stubs?.logger ? { './logger': stubs.logger } : {}),
    '../salesforce/http': stubs?.http ?? {},
    '../salesforce/traceflags': stubs?.traceflags ?? {},
    '../salesforce/streaming': stubs?.streaming ?? {},
    '../salesforce/jsforce': stubs?.jsforce ?? {},
    '../../runtime/runtimeClient': stubs?.runtime ?? {
      runtimeClient: {
        getOrgAuth:
          stubs?.org?.getOrgAuth ??
          (async ({ username }: { username?: string } = {}) => ({
            username,
            instanceUrl: 'https://example.com',
            accessToken: 'token'
          })),
        logsList: async () => [],
        readApexLog: async ({ logId }: { logId: string }) => ({
          logId,
          resolvedUsername: 'user@example.com',
          source: 'remote',
          persistence: 'failed',
          persistenceError: new Error('not stored'),
          body: '',
          sizeBytes: 0,
          truncated: false
        }),
        requireLocalLogPath: async ({ logId }: { logId: string }) => ({
          logId,
          resolvedUsername: 'user@example.com',
          source: 'remote',
          provenance: 'downloaded',
          localPath: `/tmp/${logId}.log`
        })
      }
    }
  }) as typeof import('../host/utils/tailService');
}

function loadTailProvider(stubs?: {
  org?: Record<string, unknown>;
  traceflags?: Record<string, unknown>;
  tailService?: typeof import('../host/utils/tailService');
  tailBufferSize?: number;
}) {
  class TailServiceStub {
    setOrg(_username?: string): void {}
    setWindowActive(_active: boolean): void {}
    setBufferLimit(_limit: number): void {}
    isRunning(): boolean {
      return false;
    }
    readonly bufferedLineCount = 0;
    getBufferedSnapshot() {
      return { streamId: 'test-tail', firstSeq: 0, lines: [] };
    }
    promptPoll(): void {}
    stop(): void {}
    clearLogPaths(): void {}
    clearBufferedLines(): void {}
    ensureLogSaved = async () => '/tmp/test.log';
    start = async () => undefined;
  }

  return proxyquireStrict('../provider/SfLogTailViewProvider', {
    '../runtime/runtimeClient': {
      runtimeClient: {
        orgList: stubs?.org?.listOrgs ?? (async () => []),
        getOrgAuth:
          stubs?.org?.getOrgAuth ??
          (async () => ({
            username: undefined,
            instanceUrl: 'https://example.com',
            accessToken: 'token'
          }))
      }
    },
    '../host/utils/replayDebugger': {
      ensureReplayDebuggerAvailable: async () => true
    },
    '../host/salesforce/traceflags': stubs?.traceflags ?? {},
    '../host/utils/tailService': stubs?.tailService ?? { TailService: TailServiceStub },
    ...(stubs?.tailBufferSize !== undefined
      ? { '../host/utils/config': { getNumberConfig: () => stubs.tailBufferSize, affectsConfiguration: () => false } }
      : {})
  }) as typeof import('../provider/SfLogTailViewProvider');
}

class MockDisposable implements vscode.Disposable {
  dispose(): void {
    /* noop */
  }
}

class MockWebview implements vscode.Webview {
  private _html = '';
  readonly htmlAssignments: string[] = [];
  options: vscode.WebviewOptions = {};
  cspSource = 'vscode-resource://test';
  private handler: ((e: any) => any) | undefined;
  get html(): string {
    return this._html;
  }
  set html(value: string) {
    this._html = value;
    this.htmlAssignments.push(value);
  }
  asWebviewUri(uri: vscode.Uri): vscode.Uri {
    return uri;
  }
  postMessage(_message: any): Thenable<boolean> {
    return Promise.resolve(true);
  }
  onDidReceiveMessage(listener: (e: any) => any): vscode.Disposable {
    this.handler = listener;
    return new MockDisposable();
  }
  emit(message: any) {
    return this.handler?.(message);
  }
}

class MockWebviewView implements vscode.WebviewView {
  visible = true;
  title = 'Test';
  viewType = 'electivus.apexLogViewer.tailView';
  description?: string | undefined;
  badge?: { value: number; tooltip: string } | undefined;
  webview: vscode.Webview;
  private visibilityListeners: Array<() => void> = [];
  private disposeListener: (() => void) | undefined;
  constructor(webview: vscode.Webview) {
    this.webview = webview;
  }
  show(): void {
    /* noop */
  }
  onDidChangeVisibility: vscode.Event<void> = listener => {
    this.visibilityListeners.push(listener);
    return new MockDisposable();
  };
  onDidDispose: vscode.Event<void> = listener => {
    this.disposeListener = listener;
    return new MockDisposable();
  };
  fireVisible(visible: boolean): void {
    this.visible = visible;
    for (const listener of this.visibilityListeners) {
      listener();
    }
  }
  fireDispose(): void {
    this.disposeListener?.();
  }
}

class MockWebviewPanel implements vscode.WebviewPanel {
  readonly active = true;
  visible = true;
  readonly options: vscode.WebviewPanelOptions = {};
  public title = 'Apex Tail';
  public viewColumn: vscode.ViewColumn = vscode.ViewColumn.Active;
  public webview: vscode.Webview;
  private disposeListener: (() => void) | undefined;
  private viewStateListener: ((event: vscode.WebviewPanelOnDidChangeViewStateEvent) => void) | undefined;

  constructor(
    public viewType: string,
    webview: vscode.Webview
  ) {
    this.webview = webview;
  }

  reveal(_viewColumn?: vscode.ViewColumn, _preserveFocus?: boolean): void {
    /* noop */
  }

  dispose(): void {
    this.disposeListener?.();
  }

  onDidDispose(listener: () => void): vscode.Disposable {
    this.disposeListener = listener;
    return new MockDisposable();
  }

  onDidChangeViewState(listener: (e: vscode.WebviewPanelOnDidChangeViewStateEvent) => any): vscode.Disposable {
    this.viewStateListener = listener;
    return new MockDisposable();
  }

  fireVisible(visible = true): void {
    this.visible = visible;
    this.viewStateListener?.({ webviewPanel: this } as vscode.WebviewPanelOnDidChangeViewStateEvent);
  }
}

async function remountTailSidebar(
  provider: SfLogTailViewProvider,
  clock: TestClock,
  posted: any[]
): Promise<MockWebview> {
  const webview = new MockWebview();
  webview.postMessage = (message: any) => {
    posted.push(message);
    return Promise.resolve(true);
  };
  const view = new MockWebviewView(webview);
  await provider.resolveWebviewView(view);
  await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
  await webview.emit({ type: 'ready', mountSequence: provider.getWebviewDiagnosticState().mountSequence });
  await clock.flushMicrotasks();
  return webview;
}

function postTailUpdate(provider: SfLogTailViewProvider, message: ExtensionToWebviewMessage): void {
  (provider as any).post(message, 'replayable');
}

function postTailData(provider: SfLogTailViewProvider, line: string): void {
  postTailUpdate(provider, { type: 'tailData', streamId: 'test-tail', firstSeq: 0, lines: [line] });
}

suite('TailService', () => {
  const originalDebugFlagsShow = DebugFlagsPanel.show;

  teardown(() => {
    (DebugFlagsPanel as any).show = originalDebugFlagsShow;
    __resetApiVersionFallbackStateForTests();
    setApiVersion('64.0');
  });

  /** A Tail service whose org, trace flag and stream are all at hand, as `start` needs them. */
  function startableTailService(getOrgAuth: (params?: { username?: string }) => Promise<unknown>) {
    const connection = {
      version: '64.0',
      instanceUrl: 'https://example.com',
      accessToken: 'token',
      request: async () => '',
      query: async () => ({ records: [] }),
      queryMore: async () => ({ records: [] }),
      tooling: {
        query: async () => ({ records: [] }),
        create: async () => ({ success: true, id: '1', errors: [] }),
        update: async () => ({ success: true, id: '1', errors: [] }),
        destroy: async () => ({ success: true, id: '1', errors: [] })
      },
      streaming: {} as any
    };
    return loadTailService({
      runtime: { runtimeClient: { getOrgAuth, logsList: async () => [] } },
      traceflags: { ensureUserTraceFlag: async () => false },
      http: { getEffectiveApiVersion: () => '64.0' },
      streaming: {
        createConnectionFromAuth: async () => connection,
        createLoggingStreamingClient: async () => ({
          handshake: async () => {},
          replay: () => {},
          subscribeAndAwaitAck: async () => {},
          disconnect: () => {}
        })
      }
    });
  }

  test('requires debug level', async () => {
    const posted: any[] = [];
    const { TailService } = startableTailService(async () => {
      throw new Error('getOrgAuth should not be called');
    });
    const service = new TailService(m => posted.push(m));
    await service.start(undefined);
    assert.equal(posted[0]?.type, 'error');
  });

  test('start clears stale caches', async () => {
    const { TailService } = startableTailService(async () => ({
      username: 'u',
      instanceUrl: 'https://example.com',
      accessToken: 't'
    }));
    const service = new TailService(() => {});
    (service as any).seenLogIds.add('old');
    (service as any).logIdToPath.set('old', '/tmp/old');
    await service.start('DEBUG');
    assert.equal((service as any).seenLogIds.size, 0);
    assert.equal((service as any).logIdToPath.size, 0);
    service.stop();
  });

  test('start resolves auth through the runtime client', async () => {
    const { TailService } = loadTailService({
      runtime: {
        runtimeClient: {
          getOrgAuth: async ({ username }: { username?: string } = {}) => ({
            username,
            instanceUrl: 'https://example.com',
            accessToken: 'token'
          }),
          logsList: async () => []
        }
      },
      traceflags: {
        ensureUserTraceFlag: async () => false
      },
      http: {
        getEffectiveApiVersion: () => '64.0'
      },
      streaming: {
        createConnectionFromAuth: async (auth: any, apiVersion: string) => ({
          version: apiVersion,
          instanceUrl: auth.instanceUrl,
          accessToken: auth.accessToken,
          request: async () => '',
          query: async () => ({ records: [] }),
          queryMore: async () => ({ records: [] }),
          tooling: {
            query: async () => ({ records: [] }),
            create: async () => ({ success: true, id: '1', errors: [] }),
            update: async () => ({ success: true, id: '1', errors: [] }),
            destroy: async () => ({ success: true, id: '1', errors: [] })
          },
          streaming: {} as any
        }),
        createLoggingStreamingClient: async () => ({
          handshake: async () => {},
          replay: () => {},
          subscribeAndAwaitAck: async () => {},
          disconnect: () => {}
        })
      }
    });
    const service = new TailService(() => {});
    service.setOrg('runtime-user@example.com');

    await service.start('DEBUG');

    assert.equal((service as any).currentAuth?.username, 'runtime-user@example.com');
    service.stop();
  });

  test('start recreates the tail connection after API-version fallback', async () => {
    setApiVersion('66.0');
    const auth = { username: 'legacy-user', instanceUrl: 'https://legacy.example.com', accessToken: 't' };
    const requestedVersions: string[] = [];
    const { TailService } = loadTailService({
      org: {
        getOrgAuth: async () => auth
      },
      traceflags: {
        ensureUserTraceFlag: async () => {
          recordApiVersionFallback(auth as any, '66.0', '64.0');
          return false;
        }
      },
      http: {
        getEffectiveApiVersion: () => '64.0'
      },
      streaming: {
        createConnectionFromAuth: async (_auth: any, apiVersion: string) => {
          requestedVersions.push(apiVersion);
          return {
            version: apiVersion,
            instanceUrl: auth.instanceUrl,
            accessToken: auth.accessToken,
            request: async () => '',
            query: async () => ({ records: [] }),
            queryMore: async () => ({ records: [] }),
            tooling: {
              query: async () => ({ records: [] }),
              create: async () => ({ success: true, id: '1', errors: [] }),
              update: async () => ({ success: true, id: '1', errors: [] }),
              destroy: async () => ({ success: true, id: '1', errors: [] })
            },
            streaming: {} as any
          };
        },
        createLoggingStreamingClient: async () => ({
          handshake: async () => {},
          replay: () => {},
          subscribeAndAwaitAck: async () => {},
          disconnect: () => {}
        })
      },
      jsforce: {
        requestTextWithConnection: async () => ''
      }
    });
    const service = new TailService(() => {});

    await service.start('DEBUG');

    assert.deepEqual(requestedVersions, ['64.0']);
    assert.equal((service as any).connection?.version, '64.0');
    service.stop();
  });

  test('start logs why the trace flag could not be written and keeps tailing', async () => {
    const infos: string[] = [];
    const warnings: string[] = [];
    const { TailService } = loadTailService({
      logger: {
        logInfo: (...parts: unknown[]) => infos.push(parts.join(' ')),
        logWarn: (...parts: unknown[]) => warnings.push(parts.join(' ')),
        logError: () => {},
        showOutput: () => {}
      },
      traceflags: {
        ensureUserTraceFlag: async () => {
          throw new Error("Debug level 'MISSING' was not found.");
        }
      },
      http: { getEffectiveApiVersion: () => '64.0' },
      streaming: {
        createConnectionFromAuth: async () => ({
          version: '64.0',
          tooling: { query: async () => ({ records: [] }) }
        }),
        createLoggingStreamingClient: async () => ({
          handshake: async () => {},
          replay: () => {},
          subscribeAndAwaitAck: async () => {},
          disconnect: () => {}
        })
      }
    });
    const service = new TailService(() => {});

    await service.start('MISSING');

    assert.ok(
      warnings.includes("Tail: ensure TraceFlag failed (continuing) -> Debug level 'MISSING' was not found."),
      `expected the failure reason in the warnings, got ${JSON.stringify(warnings)}`
    );
    assert.ok(
      !infos.some(line => line.startsWith('Tail: TraceFlag ')),
      `expected no trace flag success line, got ${JSON.stringify(infos)}`
    );
    assert.equal(service.isRunning(), true);
    service.stop();
  });

  suite('start window', () => {
    const NOW = Date.parse('2026-11-05T12:00:30.500Z');
    const auth = { username: 'u@example.com', instanceUrl: 'https://example.com', accessToken: 't' };
    const row = (id: string, startTime: string) => ({ Id: id, StartTime: startTime });
    const OLD_ROW = row('07L000000000OLD', '2026-11-05T11:59:00.000+0000');
    const SAME_SECOND_ROW = row('07L000000000WIN', '2026-11-05T12:00:30.000+0000');
    const AFTER_PRIME_ROW = row('07L000000000NEW', '2026-11-05T12:00:32.000+0000');

    function harness(options: {
      lists: Array<Array<{ Id: string; StartTime: string }> | Error>;
      bodyForLog?: (id: string) => string;
    }) {
      const posted: any[] = [];
      const read: string[] = [];
      const startTimes: unknown[] = [];
      let listCalls = 0;
      let acknowledge!: () => void;
      let refuse!: (error: Error) => void;
      let processor!: (message: Record<string, unknown>) => void;
      let disconnects = 0;
      const client = {
        handshake: async () => {},
        replay: () => {},
        subscribeAndAwaitAck: () =>
          new Promise<void>((resolve, reject) => {
            acknowledge = resolve;
            refuse = reject;
          }),
        disconnect: () => {
          disconnects += 1;
          refuse?.(new Error('disconnected'));
        }
      };
      const tailService = loadTailService({
        traceflags: { ensureUserTraceFlag: async () => false },
        http: { getEffectiveApiVersion: () => '64.0' },
        streaming: {
          createConnectionFromAuth: async () => ({
            version: '64.0',
            tooling: { query: async () => ({ records: [] }) }
          }),
          createLoggingStreamingClient: async (
            _connection: unknown,
            onMessage: (message: Record<string, unknown>) => void
          ) => {
            processor = onMessage;
            return client;
          }
        },
        runtime: {
          runtimeClient: {
            getOrgAuth: async () => auth,
            logsList: async () => {
              const next = options.lists[Math.min(listCalls, options.lists.length - 1)]!;
              listCalls += 1;
              if (next instanceof Error) {
                throw next;
              }
              return [...next];
            },
            requireLocalLogPath: async ({ startTime }: { startTime?: string }) => {
              startTimes.push(startTime);
              return { localPath: '/tmp/stored.log' };
            },
            readApexLog: async ({ logId, startTime }: { logId: string; startTime?: string }) => {
              read.push(logId);
              startTimes.push(startTime);
              return {
                logId,
                resolvedUsername: auth.username,
                source: 'remote',
                persistence: 'failed',
                persistenceError: new Error('not stored'),
                body: options.bodyForLog?.(logId) ?? `body of ${logId}`,
                sizeBytes: 1,
                truncated: false
              };
            }
          }
        }
      });
      const service = new tailService.TailService(m => posted.push(m));
      return {
        tailService,
        service,
        posted,
        read,
        startTimes,
        disconnects: () => disconnects,
        listCalls: () => listCalls,
        awaitingAck: () => acknowledge !== undefined,
        acknowledge: () => acknowledge(),
        refuse: (error: Error) => refuse(error),
        streamLog: (id: string) => processor({ sobject: { Id: id } }),
        running: () => posted.filter(m => m.type === 'tailStatus' && m.running === true).length,
        stopped: () => posted.filter(m => m.type === 'tailStatus' && m.running === false).length,
        errors: () => posted.filter(m => m.type === 'error').map(m => m.message)
      };
    }

    async function settle(): Promise<void> {
      for (let turn = 0; turn < 20; turn += 1) {
        await new Promise<void>(resolve => setImmediate(resolve));
      }
    }

    async function until(condition: () => boolean, label: string): Promise<void> {
      for (let turn = 0; turn < 200 && !condition(); turn += 1) {
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      assert.ok(condition(), `timed out waiting until ${label}`);
    }

    const originalNow = Date.now;
    setup(() => {
      Date.now = () => NOW;
    });
    teardown(() => {
      Date.now = originalNow;
    });

    test('tail replays the shifted host range after hidden delivery loss and keeps its stream through remount and clear', async () => {
      const h = harness({
        lists: [[]],
        bodyForLog: id =>
          id === OLD_ROW.Id ? Array.from({ length: 999 }, (_, i) => `line-${i + 1}`).join('\n') : 'before\nafter'
      });
      const { SfLogTailViewProvider } = loadTailProvider({
        tailService: h.tailService,
        tailBufferSize: 1000,
        traceflags: {
          listDebugLevels: async () => ['DEBUG'],
          getActiveUserDebugLevel: async () => 'DEBUG'
        }
      });
      const context = { extensionUri: vscode.Uri.file(path.resolve('.')) } as vscode.ExtensionContext;
      const clock = new TestClock();
      const provider = new SfLogTailViewProvider(context);
      const freshProvider = new SfLogTailViewProvider(context);
      const posted: ExtensionToWebviewMessage[] = [];
      const dropped: typeof posted = [];
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      const tailMessages = (messages: typeof posted) =>
        messages.filter(message => message.type === 'tailData' || message.type === 'tailSnapshot');
      webview.postMessage = (message: (typeof posted)[number]) => {
        (view.visible ? posted : dropped).push(message);
        return Promise.resolve(view.visible);
      };

      try {
        await provider.resolveWebviewView(view);
        await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
        await webview.emit({ type: 'ready', mountSequence: provider.getWebviewDiagnosticState().mountSequence });
        const [empty] = tailMessages(posted);
        assert.ok(empty?.type === 'tailSnapshot', 'ready must publish an authoritative empty snapshot');
        const { streamId } = empty;
        assert.ok(streamId);
        assert.deepEqual(tailMessages(posted), [{ type: 'tailSnapshot', streamId, firstSeq: 0, lines: [] }]);

        const started = webview.emit({ type: 'tailStart', debugLevel: 'DEBUG' });
        await until(h.awaitingAck, 'subscription awaits acknowledgment');
        h.acknowledge();
        await started;

        posted.length = 0;
        h.streamLog(OLD_ROW.Id);
        await until(() => tailMessages(posted).length > 0, 'visible append');
        const [initial] = tailMessages(posted);
        assert.equal(initial?.type, 'tailData');
        assert.equal(initial.streamId, streamId);
        assert.equal(initial.firstSeq, 0);
        assert.equal(initial.lines.length, 1000);

        posted.length = 0;
        view.fireVisible(false);
        h.streamLog(AFTER_PRIME_ROW.Id);
        await until(() => tailMessages(dropped).length > 0, 'hidden append was dropped');
        const [hidden] = tailMessages(dropped);
        assert.equal(hidden?.type, 'tailData');
        assert.equal(hidden.streamId, streamId);
        assert.equal(hidden.firstSeq, 1000);
        assert.equal(hidden.lines.length, 3);
        assert.deepEqual(tailMessages(posted), []);

        view.fireVisible(true);
        await until(() => tailMessages(posted).length > 0, 'authoritative visible replay');
        const replay = {
          type: 'tailSnapshot',
          streamId,
          firstSeq: 3,
          lines: [...initial.lines.slice(3), ...hidden.lines]
        };
        assert.deepEqual(tailMessages(posted), [replay]);

        posted.length = 0;
        const remounted = await remountTailSidebar(provider, clock, posted);
        assert.deepEqual(tailMessages(posted), [replay]);

        posted.length = 0;
        await remounted.emit({ type: 'tailClear' });
        assert.deepEqual(tailMessages(posted), [{ type: 'tailSnapshot', streamId, firstSeq: 1003, lines: [] }]);

        posted.length = 0;
        h.streamLog(SAME_SECOND_ROW.Id);
        await until(() => tailMessages(posted).length > 0, 'append after clear');
        const [next] = tailMessages(posted);
        assert.equal(next?.type, 'tailData');
        assert.equal(next.streamId, streamId);
        assert.equal(next.firstSeq, 1003);

        posted.length = 0;
        await remountTailSidebar(freshProvider, clock, posted);
        const [fresh] = tailMessages(posted);
        assert.equal(fresh?.type, 'tailSnapshot');
        assert.ok(fresh.streamId);
        assert.notEqual(fresh.streamId, streamId);
        assert.equal(fresh.firstSeq, 0);
        assert.deepEqual(fresh.lines, []);
      } finally {
        provider.dispose();
        freshProvider.dispose();
        clock.dispose();
      }
    });

    test('reports running only after Salesforce acknowledges the subscription', async () => {
      const h = harness({ lists: [[OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      await settle();

      assert.equal(h.running(), 0, 'no running status before the acknowledgement');
      assert.equal(h.service.isRunning(), false, 'a view refresh must not report running either');

      h.acknowledge();
      await started;

      assert.equal(h.running(), 1);
      assert.equal(h.service.isRunning(), true);
      h.service.stop();
    });

    test('shows a log written right after Start, before the subscription was live', async () => {
      const h = harness({ lists: [[OLD_ROW], [AFTER_PRIME_ROW, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.read.length === 1, 'the backfill read the log');

      assert.deepEqual(h.read, [AFTER_PRIME_ROW.Id], 'the older primed log stays hidden');
      assert.ok(
        h.posted.some(m => m.type === 'tailData' && m.lines.includes(`body of ${AFTER_PRIME_ROW.Id}`)),
        'the log body reaches the view'
      );
      h.service.stop();
    });

    test('shows a log that landed before priming finished, instead of treating it as already seen', async () => {
      const h = harness({ lists: [[SAME_SECOND_ROW, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.read.length === 1, 'the backfill read the log');

      assert.deepEqual(h.read, [SAME_SECOND_ROW.Id]);
      h.service.stop();
    });

    test('backfills several missed logs oldest first', async () => {
      const h = harness({ lists: [[OLD_ROW], [AFTER_PRIME_ROW, SAME_SECOND_ROW, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.read.length === 2, 'the backfill read both logs');

      assert.deepEqual(h.read, [SAME_SECOND_ROW.Id, AFTER_PRIME_ROW.Id]);
      h.service.stop();
    });

    test('stores a log of the list with its start time, also when it is opened after Stop', async () => {
      const h = harness({ lists: [[OLD_ROW], [AFTER_PRIME_ROW, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.read.length === 1, 'the backfill read the log');
      h.service.stop();

      await h.service.ensureLogSaved(AFTER_PRIME_ROW.Id);

      assert.deepEqual(h.startTimes, [AFTER_PRIME_ROW.StartTime, AFTER_PRIME_ROW.StartTime]);
    });

    test('a log the stream and the backfill both report is read once', async () => {
      const h = harness({ lists: [[OLD_ROW], [AFTER_PRIME_ROW, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      h.streamLog(AFTER_PRIME_ROW.Id);
      await started;
      await until(() => h.listCalls() === 2, 'the backfill listed');
      await until(() => h.read.length >= 1, 'the log was read');
      h.streamLog(AFTER_PRIME_ROW.Id);
      await settle();

      assert.deepEqual(h.read, [AFTER_PRIME_ROW.Id]);
      h.service.stop();
    });

    test('a failed priming shows no old logs as new', async () => {
      const h = harness({ lists: [new Error('list failed'), [OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await settle();

      assert.equal(h.running(), 1, 'streaming still starts');
      assert.equal(h.listCalls(), 1, 'nothing to compare against, so no backfill');
      assert.deepEqual(h.read, []);
      h.service.stop();
    });

    test('a local clock behind Salesforce shows no recent log as new', async () => {
      const startedLaterByServerClock = row('07L000000000AHD', '2026-11-05T12:05:00.000+0000');
      const h = harness({ lists: [[startedLaterByServerClock, OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.listCalls() === 2, 'the backfill listed');
      await settle();

      assert.deepEqual(h.read, []);
      h.service.stop();
    });

    test('a failed backfill leaves the live tail running', async () => {
      const h = harness({ lists: [[OLD_ROW], new Error('list failed')] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      h.acknowledge();
      await started;
      await until(() => h.listCalls() === 2, 'the backfill listed');
      await settle();

      assert.equal(h.service.isRunning(), true);
      assert.deepEqual(h.errors(), []);
      h.service.stop();
    });

    test('a refused subscription reports the error and returns to Start without ever showing Stop', async () => {
      const h = harness({ lists: [[OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      await settle();
      h.refuse(new Error('403::Forbidden'));
      await started;

      assert.equal(h.running(), 0);
      assert.equal(h.stopped(), 1);
      assert.deepEqual(h.errors(), ['Subscribe failed: 403::Forbidden']);
      assert.equal(h.service.isRunning(), false);
      assert.equal(h.disconnects(), 1, 'the refused client is released');
    });

    test('a subscription that is never acknowledged times out, and Start works again', async () => {
      const clock = new TestClock();
      try {
        const h = harness({ lists: [[OLD_ROW]] });
        const started = h.service.start('DEBUG');
        await until(() => h.listCalls() === 1, 'priming ran');
        await clock.flushMicrotasks();
        await clock.advanceBy(30_000);
        await started;

        assert.equal(h.running(), 0);
        assert.equal(h.stopped(), 1);
        assert.deepEqual(h.errors(), [
          'Subscribe failed: Salesforce did not acknowledge the log subscription within 30 seconds.'
        ]);

        const restarted = h.service.start('DEBUG');
        await clock.flushMicrotasks();
        await until(() => h.listCalls() === 2, 'the second Start primed');
        await clock.flushMicrotasks();
        h.acknowledge();
        await restarted;
        assert.equal(h.running(), 1);
        h.service.stop();
      } finally {
        clock.dispose();
      }
    });

    test('Stop during Start ends the attempt with no running status and no error', async () => {
      const h = harness({ lists: [[OLD_ROW]] });
      const started = h.service.start('DEBUG');
      await until(() => h.listCalls() === 1, 'priming ran');
      await settle();

      h.service.stop();
      await started;

      assert.equal(h.running(), 0);
      assert.equal(h.stopped(), 1);
      assert.deepEqual(h.errors(), []);
      assert.equal(h.disconnects(), 1);
    });
  });

  test('stop clears caches', () => {
    const service = new TailService(() => {});
    (service as any).seenLogIds.add('a');
    (service as any).logIdToPath.set('a', 'b');
    service.stop();
    assert.equal((service as any).seenLogIds.size, 0);
    assert.equal((service as any).logIdToPath.size, 0);
  });

  test('stop cleans streaming client and connection state', () => {
    const service = new TailService(() => {});
    let streamDisconnect = false;
    (service as any).streamingClient = {
      disconnect() {
        streamDisconnect = true;
      }
    };
    (service as any).connection = { instanceUrl: 'i' };
    (service as any).currentAuth = { username: 'u' } as any;
    service.stop();
    assert.equal(streamDisconnect, true);
    assert.equal((service as any).streamingClient, undefined);
    assert.equal((service as any).connection, undefined);
    assert.equal((service as any).currentAuth, undefined);
  });

  test('setBufferLimit clamps to the shared maximum and trims buffered replay lines', () => {
    const service = new TailService(() => {});
    (service as any).bufferedLines = Array.from({ length: MAX_TAIL_BUFFER_LINES + 25 }, (_, index) => `line-${index}`);

    service.setBufferLimit(Number.MAX_SAFE_INTEGER);

    assert.equal(service.getBufferedSnapshot().lines.length, MAX_TAIL_BUFFER_LINES);
  });

  test('buffer trimming preserves the newest logical tail window without shifting the whole array each append', () => {
    const service = new TailService(() => {});
    service.setBufferLimit(1000);

    (service as any).appendBufferedLines(Array.from({ length: 1000 }, (_, index) => `line-${index}`));
    (service as any).appendBufferedLines(['line-1000']);

    const { firstSeq, lines } = service.getBufferedSnapshot();
    assert.equal(firstSeq, 1);
    assert.deepEqual(lines.slice(0, 3), ['line-1', 'line-2', 'line-3']);
    assert.deepEqual(lines.slice(-3), ['line-998', 'line-999', 'line-1000']);
    assert.equal((service as any).bufferedLinesOffset > 0, true, 'trim should advance the logical head');
  });

  test('selectOrg resets caches and stops tail', async () => {
    const clock = new TestClock();
    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const webview = new MockWebview();
    const view = new MockWebviewView(webview);
    const posted: any[] = [];
    webview.postMessage = (message: any) => {
      posted.push(message);
      return Promise.resolve(true);
    };
    (provider as any).sendOrgs = async () => {};
    (provider as any).sendDebugLevels = async () => {};
    await provider.resolveWebviewView(view);
    await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
    await webview.emit({ type: 'ready', mountSequence: provider.getWebviewDiagnosticState().mountSequence });
    await clock.flushMicrotasks();
    posted.length = 0;
    const service = (provider as any).tailService;
    (service as any).seenLogIds.add('x');
    (service as any).logIdToPath.set('x', 'y');
    (service as any).bufferedLines = ['USER_DEBUG|stale'];
    (service as any).run = { subscribed: true };
    await webview.emit({ type: 'selectOrg', target: 'newOrg' });
    assert.equal((service as any).seenLogIds.size, 0);
    assert.equal((service as any).logIdToPath.size, 0);
    assert.equal(service.isRunning(), false);
    assert.equal(
      posted.some(message => message?.type === 'tailSnapshot' && message.firstSeq === 1 && !message.lines.length),
      true,
      'switching orgs should clear the visible tail buffer'
    );
    clock.dispose();
  });

  test('sendDebugLevels selects the first available level when no active trace flag exists', async () => {
    const { SfLogTailViewProvider } = loadTailProvider({
      org: {
        getOrgAuth: async () => ({ username: 'u', instanceUrl: 'https://example.com', accessToken: 't' })
      },
      traceflags: {
        listDebugLevels: async () => ['ALV_E2E'],
        getActiveUserDebugLevel: async () => undefined,
        ensureDefaultTailDebugLevel: async () => {
          throw new Error('should not create a fallback debug level when records already exist');
        }
      }
    });
    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const posted: any[] = [];

    (provider as any).post = (message: any) => {
      posted.push(message);
    };
    await (provider as any).sendDebugLevels();

    assert.deepEqual(posted.at(-1), { type: 'debugLevels', data: ['ALV_E2E'], active: 'ALV_E2E' });
  });

  test('sendDebugLevels creates a fallback debug level when the org has none', async () => {
    const { SfLogTailViewProvider } = loadTailProvider({
      org: {
        getOrgAuth: async () => ({ username: 'u', instanceUrl: 'https://example.com', accessToken: 't' })
      },
      traceflags: {
        listDebugLevels: async () => [],
        getActiveUserDebugLevel: async () => undefined,
        ensureDefaultTailDebugLevel: async () => 'ALV_DEVELOPER_FOCUS'
      }
    });
    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const posted: any[] = [];

    (provider as any).post = (message: any) => {
      posted.push(message);
    };
    await (provider as any).sendDebugLevels();

    assert.deepEqual(posted.at(-1), {
      type: 'debugLevels',
      data: ['ALV_DEVELOPER_FOCUS'],
      active: 'ALV_DEVELOPER_FOCUS'
    });
  });

  test('sendDebugLevels does not create a fallback debug level when listing levels fails', async () => {
    let ensureCalls = 0;
    const { SfLogTailViewProvider } = loadTailProvider({
      org: {
        getOrgAuth: async () => ({ username: 'u', instanceUrl: 'https://example.com', accessToken: 't' })
      },
      traceflags: {
        listDebugLevels: async () => {
          throw new Error('temporary read failure');
        },
        getActiveUserDebugLevel: async () => undefined,
        ensureDefaultTailDebugLevel: async () => {
          ensureCalls++;
          return 'ALV_DEVELOPER_FOCUS';
        }
      }
    });
    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const posted: any[] = [];

    (provider as any).post = (message: any) => {
      posted.push(message);
    };
    await (provider as any).sendDebugLevels();

    assert.equal(ensureCalls, 0);
    assert.deepEqual(posted.at(-1), { type: 'debugLevels', data: [], active: undefined });
  });

  test('retries log ID after fetch failure', async () => {
    let calls = 0;
    const tailFetch = async () => {
      calls++;
      if (calls === 1) {
        throw new Error('fail');
      }
      return {
        logId: '1',
        resolvedUsername: 'u',
        source: 'remote',
        persistence: 'failed',
        persistenceError: new Error('not stored'),
        body: 'body',
        sizeBytes: 4,
        truncated: false
      };
    };
    const { TailService: RetryingTailService } = loadTailService({
      runtime: {
        runtimeClient: {
          getOrgAuth: async () => ({ username: 'u', instanceUrl: 'i', accessToken: 't' }),
          readApexLog: tailFetch
        }
      }
    });
    const retryService = new RetryingTailService(() => {});
    (retryService as any).run = { subscribed: true };
    (retryService as any).currentAuth = { username: 'u', instanceUrl: 'i', accessToken: 't' };
    (retryService as any).emitLogWithHeader = async () => {};
    await (retryService as any).handleIncomingLogId('1');
    assert.equal(calls, 1);
    assert.equal((retryService as any).seenLogIds.has('1'), false);
    await (retryService as any).handleIncomingLogId('1');
    assert.equal(calls, 2);
    assert.equal((retryService as any).seenLogIds.has('1'), true);
  });

  test('ensureLogSaved delegates cancellation to the shared lifecycle', async () => {
    const controller = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    const { TailService: LifecycleTailService } = loadTailService({
      runtime: {
        runtimeClient: {
          getOrgAuth: async () => ({ username: 'u', instanceUrl: 'i', accessToken: 't' }),
          requireLocalLogPath: async (_params: unknown, signal?: AbortSignal) => {
            receivedSignal = signal;
            await new Promise<void>((_resolve, reject) =>
              signal?.addEventListener(
                'abort',
                () => {
                  const error = new Error('aborted');
                  error.name = 'AbortError';
                  reject(error);
                },
                { once: true }
              )
            );
            throw new Error('unreachable');
          }
        }
      }
    });
    const service = new LifecycleTailService(() => {});

    const pending = service.ensureLogSaved('07Lxx0000000001', controller.signal);
    controller.abort();

    await assert.rejects(pending, /aborted/i);
    assert.equal(receivedSignal, controller.signal);
  });

  test('replay treats AbortError from ensureLogSaved as cancellation', async () => {
    const originalExecuteCommand = vscode.commands.executeCommand;
    const originalWithProgress = vscode.window.withProgress;
    const executed: Array<{ command: string; args: any[] }> = [];
    (vscode.commands as any).executeCommand = async (command: string, ...args: any[]) => {
      executed.push({ command, args });
      return undefined;
    };
    (vscode.window as any).withProgress = async (_options: any, task: any) =>
      task(
        { report() {} },
        {
          isCancellationRequested: false,
          onCancellationRequested: () => new MockDisposable()
        }
      );

    try {
      const { SfLogTailViewProvider } = loadTailProvider();
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const posted: any[] = [];
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);

      (provider as any).post = (message: any) => {
        posted.push(message);
      };
      (provider as any).sendOrgs = async () => {};
      (provider as any).sendDebugLevels = async () => {};
      await provider.resolveWebviewView(view);

      (provider as any).tailService.ensureLogSaved = async () => {
        const error = new Error('Request aborted');
        error.name = 'AbortError';
        throw error;
      };

      await webview.emit({ type: 'replay', logId: '07Lxx0000000001' });

      assert.equal(
        posted.some(message => message?.type === 'error'),
        false,
        'AbortError should be treated as cancellation'
      );
      assert.equal(
        executed.some(
          entry =>
            entry.command === 'sf.launch.replay.debugger.logfile' ||
            entry.command === 'sfdx.launch.replay.debugger.logfile'
        ),
        false,
        'replay debugger should not launch after cancellation'
      );
    } finally {
      (vscode.commands as any).executeCommand = originalExecuteCommand;
      (vscode.window as any).withProgress = originalWithProgress;
    }
  });

  test('openDebugFlags opens debug flags panel from tail view', async () => {
    const clock = new TestClock();
    const opened: Array<{ selectedOrg?: string; sourceView?: string }> = [];
    (DebugFlagsPanel as any).show = async (options: any) => {
      opened.push(options || {});
    };

    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const webview = new MockWebview();
    const view = new MockWebviewView(webview);
    (provider as any).sendOrgs = async () => {};
    (provider as any).sendDebugLevels = async () => {};
    (provider as any).refreshViewState = async () => undefined;
    await provider.resolveWebviewView(view);
    await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
    const mountSequence = provider.getWebviewDiagnosticState().mountSequence;
    await webview.emit({ type: 'ready', mountSequence });

    await webview.emit({ type: 'selectOrg', target: 'tail-user@example.com' });
    await webview.emit({ type: 'openDebugFlags' });

    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.selectedOrg, 'tail-user@example.com');
    assert.equal(opened[0]?.sourceView, 'tail');
    clock.dispose();
  });

  test('editor tail panel resolves html and stays idle after ready', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const posted: any[] = [];
      const webview = new MockWebview();
      webview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };
      const panel = new MockWebviewPanel('electivus.apexLogViewer.tailView.editorPanel', webview);

      (provider as any).sendOrgs = async () => {
        posted.push({ type: 'sendOrgsCalled' });
      };
      (provider as any).sendDebugLevels = async () => {
        posted.push({ type: 'sendDebugLevelsCalled' });
      };

      provider.resolveWebviewPanel(panel);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      assert.ok(webview.html.includes('media/tail.js'));
      assert.ok(
        posted.some(message => message?.type === 'init'),
        'should post init message'
      );
      assert.ok(
        posted.some(message => message?.type === 'sendOrgsCalled'),
        'should refresh org state on ready'
      );
      assert.ok(
        posted.some(message => message?.type === 'sendDebugLevelsCalled'),
        'should refresh debug levels on ready'
      );
      assert.equal(
        (provider as any).tailService.isRunning(),
        false,
        'editor tail should stay idle until explicit start'
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail replays an explicit error clear after hidden recovery', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      const posted: any[] = [];
      let dropVisibleReplay = false;
      webview.postMessage = (message: any) => {
        if (!view.visible) {
          return Promise.resolve(false);
        }
        if (dropVisibleReplay) {
          return Promise.resolve(false);
        }
        posted.push(message);
        return Promise.resolve(true);
      };

      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready', mountSequence: provider.getWebviewDiagnosticState().mountSequence });
      await clock.flushMicrotasks();

      postTailUpdate(provider, { type: 'error', message: 'tail failed' });
      posted.length = 0;

      view.fireVisible(false);
      postTailData(provider, 'USER_DEBUG|recovered while hidden');
      await clock.flushMicrotasks();

      assert.equal(posted.length, 0, 'hidden recovery messages are not delivered in this test harness');

      dropVisibleReplay = true;
      view.fireVisible(true);
      await clock.flushMicrotasks();

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === undefined),
        false,
        'dropped visible tail replay should not count as a delivered clear'
      );

      dropVisibleReplay = false;
      posted.length = 0;
      await clock.advanceBy(1000);

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === undefined),
        true,
        'visible retry should still include the stale retained Tail error clear'
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail remount replays the latest error until successful data clears it', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      const posted: any[] = [];
      webview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };

      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      postTailUpdate(provider, { type: 'error', message: 'tail failed' });
      posted.length = 0;

      await remountTailSidebar(provider, clock, posted);

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === 'tail failed'),
        true
      );

      postTailData(provider, 'USER_DEBUG|hello');
      posted.length = 0;

      await remountTailSidebar(provider, clock, posted);

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message !== undefined),
        false,
        'the replacement may receive an explicit clear but must not replay the stale Tail error'
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail remount preserves errors across replayed buffered lines until live recovery clears them', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      const posted: any[] = [];
      webview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };

      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      (provider as any).tailService.bufferedLines = ['USER_DEBUG|buffered'];
      postTailUpdate(provider, { type: 'error', message: 'tail failed' });

      for (let attempt = 0; attempt < 2; attempt += 1) {
        posted.length = 0;
        await remountTailSidebar(provider, clock, posted);

        assert.equal(
          posted.some(message => message?.type === 'error' && message?.message === 'tail failed'),
          true
        );
      }

      posted.length = 0;
      postTailData(provider, 'USER_DEBUG|recovered');

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === undefined),
        true
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail recovery clears the webview error banner when status or data succeeds', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const panel = new MockWebviewPanel('electivus.apexLogViewer.tailView.editorPanel', webview);
      const posted: any[] = [];
      webview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };

      (provider as any).refreshViewState = async () => undefined;

      provider.resolveWebviewPanel(panel);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      postTailUpdate(provider, { type: 'error', message: 'tail failed' });
      posted.length = 0;
      postTailUpdate(provider, { type: 'tailStatus', running: true });

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === undefined),
        true
      );

      postTailUpdate(provider, { type: 'error', message: 'tail failed again' });
      posted.length = 0;
      postTailData(provider, 'USER_DEBUG|hello');

      assert.equal(
        posted.some(message => message?.type === 'error' && message?.message === undefined),
        true
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail retries bootstrap after a failed debug-level snapshot on remount', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const panel = new MockWebviewPanel('electivus.apexLogViewer.tailView.editorPanel', webview);
      const calls: string[] = [];

      postTailUpdate(provider, { type: 'orgs', data: [], selected: undefined });
      postTailUpdate(provider, { type: 'debugLevels', data: [] });
      (provider as any).debugLevelsBootstrapNeedsRefresh = true;
      (provider as any).refreshViewState = async () => {
        calls.push('refreshViewState');
      };

      provider.resolveWebviewPanel(panel);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      assert.deepEqual(calls, ['refreshViewState']);
    } finally {
      clock.dispose();
    }
  });

  test('tail remount refreshes cached metadata in the background', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      const calls: Array<{ showLoading?: boolean }> = [];
      const posted: any[] = [];

      postTailUpdate(provider, { type: 'orgs', data: [], selected: undefined });
      postTailUpdate(provider, { type: 'debugLevels', data: [] });
      (provider as any).refreshViewState = async (options?: { showLoading?: boolean }) => {
        calls.push(options ?? {});
      };

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({ type: 'ready' });
      await clock.flushMicrotasks();

      assert.deepEqual(calls, [], 'initial ready should rely on the cached snapshot');

      await remountTailSidebar(provider, clock, posted);

      assert.deepEqual(calls, [{ showLoading: false }], 'remount should silently refresh cached metadata');
    } finally {
      clock.dispose();
    }
  });

  test('tail replay preserves selected org, configuration, running state, buffer, and error', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const posted: any[] = [];
      const webview = new MockWebview();
      webview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };

      postTailUpdate(provider, {
        type: 'orgs',
        data: [{ username: 'selected@example.com', alias: 'selected' }],
        selected: 'selected@example.com'
      });
      postTailUpdate(provider, { type: 'debugLevels', data: ['ALV_Tail'], active: 'ALV_Tail' });
      postTailUpdate(provider, { type: 'tailConfig', tailBufferSize: 321 });
      postTailUpdate(provider, { type: 'tailStatus', running: true });
      (provider as any).tailService.bufferedLines = ['USER_DEBUG|first', 'USER_DEBUG|second'];
      postTailUpdate(provider, { type: 'error', message: 'tail failed' });
      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(new MockWebviewView(webview));
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({
        type: 'ready',
        mountSequence: provider.getWebviewDiagnosticState().mountSequence
      });
      await clock.flushMicrotasks();

      assert.ok(
        posted.some(
          message =>
            message?.type === 'orgs' &&
            message?.selected === 'selected@example.com' &&
            message?.data?.[0]?.username === 'selected@example.com'
        )
      );
      assert.ok(posted.some(message => message?.type === 'tailConfig' && message?.tailBufferSize === 321));
      assert.ok(posted.some(message => message?.type === 'tailStatus' && message?.running === true));
      const snapshot = posted.find(message => message?.type === 'tailSnapshot');
      assert.deepEqual(snapshot?.lines, ['USER_DEBUG|first', 'USER_DEBUG|second']);
      assert.ok(posted.some(message => message?.type === 'error' && message?.message === 'tail failed'));
    } finally {
      clock.dispose();
    }
  });

  test('tail bootstrap failure remains surface-owned and does not reset readiness', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      (provider as any).refreshViewState = async () => {
        throw new Error('tail bootstrap failed');
      };

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({
        type: 'ready',
        mountSequence: provider.getWebviewDiagnosticState().mountSequence
      });
      await clock.flushMicrotasks();

      assert.equal(provider.isReady(), true);
    } finally {
      clock.dispose();
    }
  });

  test('tail host replacement preserves the active stream and replays its running status', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const firstWebview = new MockWebview();
      const firstView = new MockWebviewView(firstWebview);
      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(firstView);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await firstWebview.emit({
        type: 'ready',
        mountSequence: provider.getWebviewDiagnosticState().mountSequence
      });
      await clock.flushMicrotasks();

      (provider as any).tailService.run = { subscribed: true };
      postTailUpdate(provider, { type: 'tailStatus', running: true });
      await clock.flushMicrotasks();

      const posted: any[] = [];
      const replacementWebview = new MockWebview();
      replacementWebview.postMessage = (message: any) => {
        posted.push(message);
        return Promise.resolve(true);
      };
      await provider.resolveWebviewView(new MockWebviewView(replacementWebview));
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await replacementWebview.emit({
        type: 'ready',
        mountSequence: provider.getWebviewDiagnosticState().mountSequence
      });
      await clock.flushMicrotasks();

      assert.equal((provider as any).tailService.isRunning(), true, 'replacement should not stop the active tail');
      assert.ok(
        posted.some(message => message?.type === 'tailStatus' && message?.running === true),
        'replacement should replay the latest running state'
      );
    } finally {
      clock.dispose();
    }
  });

  test('tail host disposal stops the active stream while retaining the provider for recovery', async () => {
    const clock = new TestClock();
    try {
      const context = {
        extensionUri: vscode.Uri.file(path.resolve('.')),
        subscriptions: [] as vscode.Disposable[]
      } as unknown as vscode.ExtensionContext;
      const provider = new SfLogTailViewProvider(context);
      const webview = new MockWebview();
      const view = new MockWebviewView(webview);
      (provider as any).refreshViewState = async () => undefined;

      await provider.resolveWebviewView(view);
      await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
      await webview.emit({
        type: 'ready',
        mountSequence: provider.getWebviewDiagnosticState().mountSequence
      });
      await clock.flushMicrotasks();

      (provider as any).tailService.run = { subscribed: true };
      postTailUpdate(provider, { type: 'tailStatus', running: true });
      view.fireDispose();
      await clock.flushMicrotasks();

      assert.equal(provider.isReady(), false);
      assert.equal(provider.getWebviewDiagnosticState().disposed, false);
      assert.equal(provider.getWebviewDiagnosticState().snapshots.tailRunning, false);
    } finally {
      clock.dispose();
    }
  });

  test('syncSelectedOrg refreshes an existing editor tail session and stops the current stream', async () => {
    const clock = new TestClock();
    const context = {
      extensionUri: vscode.Uri.file(path.resolve('.')),
      subscriptions: [] as vscode.Disposable[]
    } as unknown as vscode.ExtensionContext;
    const provider = new SfLogTailViewProvider(context);
    const webview = new MockWebview();
    const panel = new MockWebviewPanel('electivus.apexLogViewer.tailView.editorPanel', webview);
    const calls: string[] = [];
    const posted: any[] = [];
    webview.postMessage = (message: any) => {
      posted.push(message);
      return Promise.resolve(true);
    };

    postTailUpdate(provider, { type: 'orgs', data: [], selected: undefined });
    postTailUpdate(provider, { type: 'debugLevels', data: [] });
    (provider as any).refreshViewState = async () => {
      calls.push('refreshViewState');
    };
    provider.resolveWebviewPanel(panel);
    await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
    await webview.emit({ type: 'ready', mountSequence: provider.getWebviewDiagnosticState().mountSequence });
    await clock.flushMicrotasks();
    posted.length = 0;
    calls.length = 0;
    provider.setSelectedOrg('tail-first@example.com');
    (provider as any).tailService.setOrg('tail-first@example.com');
    (provider as any).tailService.bufferedLines = ['USER_DEBUG|stale'];
    (provider as any).tailService.run = { subscribed: true };
    await provider.syncSelectedOrg('tail-second@example.com');

    assert.equal(provider.getSelectedOrg(), 'tail-second@example.com');
    assert.equal((provider as any).tailService.isRunning(), false, 'should stop the previous tail session');
    assert.equal(
      posted.some(message => message?.type === 'tailSnapshot' && message.firstSeq === 1 && !message.lines.length),
      true,
      'syncSelectedOrg should clear buffered lines before refreshing the next org'
    );
    assert.deepEqual(calls, ['refreshViewState']);
    clock.dispose();
  });
});
