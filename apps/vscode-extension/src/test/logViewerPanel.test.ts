import assert from 'assert/strict';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import proxyquire from 'proxyquire';
import * as vscode from 'vscode';
import type { LogViewerToWebviewMessage } from '../shared/logViewerMessages';

type InitMessage = Extract<LogViewerToWebviewMessage, { type: 'logViewerInit' }>;
type TriageUpdateMessage = Extract<LogViewerToWebviewMessage, { type: 'logViewerTriageUpdate' }>;

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

class MockDisposable implements vscode.Disposable {
  dispose(): void {
    /* noop */
  }
}

class MockWebview implements vscode.Webview {
  html = '';
  options: vscode.WebviewOptions = {};
  cspSource = 'vscode-resource://test';
  private messageListener: ((message: any) => void) | undefined;
  postedMessages: LogViewerToWebviewMessage[] = [];

  asWebviewUri(uri: vscode.Uri): vscode.Uri {
    return uri;
  }

  postMessage(message: unknown): Thenable<boolean> {
    this.postedMessages.push(message as LogViewerToWebviewMessage);
    return Promise.resolve(true);
  }

  onDidReceiveMessage(listener: (e: any) => any): vscode.Disposable {
    this.messageListener = listener;
    return new MockDisposable();
  }

  emitMessage(message: unknown): void {
    this.messageListener?.(message);
  }
}

class MockWebviewPanel implements vscode.WebviewPanel {
  active = true;
  readonly visible = true;
  readonly options: vscode.WebviewPanelOptions = {};
  public viewType: string;
  public title = 'Apex Log Viewer';
  public viewColumn: vscode.ViewColumn = vscode.ViewColumn.Active;
  public webview: MockWebview;
  private onDispose: (() => void) | undefined;
  private onChangeViewState: ((e: vscode.WebviewPanelOnDidChangeViewStateEvent) => void) | undefined;

  constructor(viewType: string, webview: MockWebview) {
    this.viewType = viewType;
    this.webview = webview;
  }

  onDidDispose(_listener: () => void, _thisArg?: unknown, _disposables?: unknown): vscode.Disposable {
    this.onDispose = _listener;
    return new MockDisposable();
  }

  onDidChangeViewState(
    listener: (e: vscode.WebviewPanelOnDidChangeViewStateEvent) => void,
    _thisArg?: unknown,
    _disposables?: unknown
  ): vscode.Disposable {
    this.onChangeViewState = listener;
    return new MockDisposable();
  }

  reveal(_viewColumn?: vscode.ViewColumn, _preserveFocus?: boolean): void {
    this.onChangeViewState?.({ webviewPanel: this });
  }

  dispose(): void {
    this.onDispose?.();
  }
}

function createDeferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createPanelHarness(stubs: { summarizeLogFile: () => Promise<unknown> }) {
  const executionMapShows: unknown[] = [];
  const webview = new MockWebview();
  const panel = new MockWebviewPanel('electivus.apexLogViewer.logsView.logPanel', webview);
  const ExtensionContext = {
    extensionUri: vscode.Uri.file(process.cwd()),
    subscriptions: [] as vscode.Disposable[]
  } as vscode.ExtensionContext;

  const vscodeMock = {
    ...vscode,
    Uri: vscode.Uri,
    window: {
      activeTextEditor: undefined,
      createWebviewPanel: () => panel
    },
    workspace: {
      openTextDocument: async () => ({})
    },
    env: {
      language: 'en-US'
    }
  };

  const { LogViewerPanel } = proxyquireStrict('../panel/LogViewerPanel', {
    vscode: vscodeMock,
    '../host/utils/editorTabs': proxyquireStrict('../host/utils/editorTabs', { vscode: vscodeMock }),
    './ExecutionMapPanel': {
      ExecutionMapPanel: { show: async (log: unknown) => void executionMapShows.push(log) }
    },
    '../host/services/logTriage': {
      summarizeLogFile: stubs.summarizeLogFile
    },
    '../host/utils/webviewHtml': { buildWebviewHtml: () => '<html />' },
    '../host/utils/logger': {
      logInfo: () => undefined,
      logWarn: () => undefined,
      logError: () => undefined,
      showOutput: () => undefined,
      setTraceEnabled: () => undefined,
      disposeLogger: () => undefined
    }
  });
  (LogViewerPanel as any).initialize(ExtensionContext);

  return { LogViewerPanel, panel, webview, executionMapShows, context: ExtensionContext };
}

function nextTick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function createLogFile(): Promise<{ filePath: string; cleanup: () => Promise<void> }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'logViewerPanel-'));
  const filePath = path.join(dir, 'sample.log');
  await fs.writeFile(filePath, 'INFO start');
  return {
    filePath,
    cleanup: () => fs.rm(dir, { recursive: true, force: true })
  };
}

suite('LogViewerPanel', () => {
  test('opens the Execution Map of its log', async () => {
    const { LogViewerPanel, panel, webview, executionMapShows } = createPanelHarness({
      summarizeLogFile: async () => undefined
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-001', filePath });
      webview.emitMessage({ type: 'logViewerOpenMap' });

      assert.deepEqual(executionMapShows, [{ logId: 'LOG-001', filePath }]);
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('names the log of the panel that has the focus, and none when no panel has it', async () => {
    const { LogViewerPanel, panel } = createPanelHarness({ summarizeLogFile: async () => undefined });
    const { filePath, cleanup } = await createLogFile();

    try {
      assert.equal(LogViewerPanel.activeLog, undefined);
      await LogViewerPanel.show({ logId: 'LOG-001', filePath });
      assert.deepEqual(LogViewerPanel.activeLog, { logId: 'LOG-001', filePath });
      panel.active = false;
      assert.equal(LogViewerPanel.activeLog, undefined);
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('posts logViewerInit immediately after logViewerReady with no triage payload', async () => {
    const summary = createDeferred<unknown>();
    const { LogViewerPanel, panel, webview } = createPanelHarness({
      summarizeLogFile: () => summary.promise
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-001', filePath });
      webview.emitMessage({ type: 'logViewerReady' });

      assert.equal(webview.postedMessages.length, 1, 'expected exactly one message from initial init');
      const initMessage = webview.postedMessages[0] as InitMessage;
      assert.equal(initMessage.type, 'logViewerInit');
      assert.equal(initMessage.logId, 'LOG-001');
      assert.equal(initMessage.fileName, 'sample.log');
      assert.equal(initMessage.locale, 'en-US');
      assert.ok(!('triage' in initMessage), 'triage should remain optional on logViewerInit');
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('posts logViewerTriageUpdate after async summarizeLogFile resolves', async () => {
    const summary = createDeferred<unknown>();
    const { LogViewerPanel, panel, webview } = createPanelHarness({
      summarizeLogFile: () => summary.promise
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-002', filePath });
      webview.emitMessage({ type: 'logViewerReady' });

      summary.resolve({
        hasErrors: true,
        primaryReason: 'Fatal exception',
        reasons: [
          {
            code: 'fatal_exception',
            severity: 'error',
            summary: 'Fatal exception',
            line: 2,
            eventType: 'EXCEPTION_THROWN'
          },
          {
            code: 'invalid_code',
            severity: 'other',
            summary: 'Invalid entry should be removed by normalization',
            line: 3
          } as unknown
        ]
      } as unknown);

      await new Promise(resolve => setTimeout(resolve, 0));
      await nextTick();

      const updateMessage = webview.postedMessages.find(
        (msg): msg is TriageUpdateMessage => msg.type === 'logViewerTriageUpdate'
      );
      assert.ok(updateMessage);
      assert.equal(updateMessage.logId, 'LOG-002');
      assert.equal(updateMessage.triage?.hasErrors, true);
      assert.equal(updateMessage.triage?.primaryReason, 'Fatal exception');
      assert.equal(updateMessage.triage?.reasons.length, 1, 'invalid reasons should be normalized away');
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('recomputes triage when refreshing an existing panel', async () => {
    const firstSummary = createDeferred<unknown>();
    const secondSummary = createDeferred<unknown>();
    const summarizeQueue: Array<() => Promise<unknown>> = [() => firstSummary.promise, () => secondSummary.promise];
    const { LogViewerPanel, panel, webview } = createPanelHarness({
      summarizeLogFile: () => summarizeQueue.shift()!()
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-004', filePath });
      webview.emitMessage({ type: 'logViewerReady' });

      firstSummary.resolve({
        hasErrors: true,
        primaryReason: 'Initial issue',
        reasons: [
          {
            code: 'initial',
            severity: 'error',
            summary: 'Initial issue'
          }
        ]
      });

      await nextTick();

      const firstUpdateMessages = webview.postedMessages.filter(
        (msg): msg is TriageUpdateMessage => msg.type === 'logViewerTriageUpdate'
      );
      assert.equal(firstUpdateMessages.length, 1);

      await LogViewerPanel.show({ logId: 'LOG-004', filePath });
      assert.equal(webview.postedMessages[0]?.type, 'logViewerInit', 'existing panel should still send init payloads');

      secondSummary.resolve({
        hasErrors: false,
        primaryReason: undefined,
        reasons: []
      });

      await nextTick();

      const updateMessages = webview.postedMessages.filter(
        (msg): msg is TriageUpdateMessage => msg.type === 'logViewerTriageUpdate'
      );
      assert.equal(updateMessages.length, 2);
      const refreshTriageUpdate = updateMessages[1];
      assert.ok(refreshTriageUpdate);
      assert.equal(refreshTriageUpdate.triage?.hasErrors, false);
      assert.equal(refreshTriageUpdate.triage?.primaryReason, undefined);
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('still posts initial init payload and terminal triage update when triage is unavailable or slow', async () => {
    const { LogViewerPanel, panel, webview } = createPanelHarness({
      summarizeLogFile: () => Promise.reject(new Error('triage unavailable'))
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-003', filePath });
      webview.emitMessage({ type: 'logViewerReady' });

      assert.equal(webview.postedMessages.length >= 1, true);
      const initMessage = webview.postedMessages[0] as InitMessage;
      assert.equal(initMessage.type, 'logViewerInit');
      assert.equal(initMessage.logId, 'LOG-003');
      assert.ok(!('triage' in initMessage), 'triage should be optional until async resolution');

      await new Promise(resolve => setTimeout(resolve, 10));
      await nextTick();
      const triageMessage = webview.postedMessages.find(
        (msg): msg is TriageUpdateMessage => msg.type === 'logViewerTriageUpdate'
      );
      assert.ok(triageMessage, 'triage update should still be posted as a terminal signal');
      assert.equal(triageMessage.logId, 'LOG-003');
      assert.ok(!('triage' in triageMessage), 'triage payload should be omitted for terminal failure signaling');
    } finally {
      panel.dispose();
      await cleanup();
    }
  });

  test('does not post triage updates after dispose', async () => {
    const summary = createDeferred<unknown>();
    const { LogViewerPanel, webview, panel } = createPanelHarness({
      summarizeLogFile: () => summary.promise
    });
    const { filePath, cleanup } = await createLogFile();

    try {
      await LogViewerPanel.show({ logId: 'LOG-005', filePath });
      webview.emitMessage({ type: 'logViewerReady' });

      panel.dispose();
      summary.resolve({
        hasErrors: true,
        primaryReason: 'Should not post',
        reasons: []
      });

      await nextTick();
      assert.equal(
        webview.postedMessages.filter(msg => msg.type === 'logViewerTriageUpdate').length,
        0,
        'disposed panel should ignore resolved triage'
      );
    } finally {
      panel.dispose();
      await cleanup();
    }
  });
});
