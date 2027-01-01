import assert from 'assert/strict';
import * as path from 'path';
import proxyquire from 'proxyquire';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

type RegisteredCommand = (...args: any[]) => Promise<unknown> | unknown;

function createDisposable() {
  return { dispose: () => undefined };
}

function createContext() {
  return {
    subscriptions: [],
    globalState: {
      get: () => undefined,
      update: async () => undefined,
      keys: () => []
    }
  } as any;
}

function createExtensionHarness(options: {
  salesforceProject?: {
    workspaceRoot: string;
    projectFilePath: string;
    sourceApiVersion?: string;
    readErrorMessage?: string;
    parseErrorMessage?: string;
  };
  appRoot?: string;
  viewedLog?: { logId: string; filePath: string };
  activeDocument?: any;
  isApexLogDocument?: boolean;
  logId?: string;
  orgs?: Array<{ username: string; isDefaultUsername?: boolean }>;
  initialLogsSelectedOrg?: string;
  initialTailSelectedOrg?: string;
  logsViewResolved?: boolean;
  findSalesforceProjectInfo?: () => Promise<unknown>;
  clearExpiredCache?: () => Promise<void>;
  /** The real cache module, in place of the stub, to observe what activation leaves in `globalState`. */
  cacheManagerModule?: unknown;
}) {
  const commands = new Map<string, RegisteredCommand>();
  const events: Array<{ name: string; props?: Record<string, string>; measurements?: Record<string, number> }> = [];
  const setApiVersionCalls: string[] = [];
  const timeoutCallbacks: Array<() => Promise<void> | void> = [];
  const orgListCalls: boolean[] = [];
  const getOrgAuthCalls: Array<string | undefined> = [];
  const logViewerShows: Array<{ logId: string; filePath: string }> = [];
  const executionMapShows: Array<{ logId: string; filePath: string }> = [];
  const infoMessages: string[] = [];
  const warningMessages: string[] = [];
  const errorMessages: string[] = [];
  const logsEditorShows: Array<{ selectedOrg?: string }> = [];
  const tailEditorShows: Array<{ selectedOrg?: string }> = [];
  const tailSyncSelectedOrgCalls: Array<string | undefined> = [];
  const tailRefreshViewStateCalls: number[] = [];
  const logsTailCalls: number[] = [];
  const logsRefreshCalls: number[] = [];
  const webviewProviderRegistrations: Array<{ viewId: string; options?: any }> = [];
  const customLogsRegistrations: Array<{ logsSelectedOrg: () => string | undefined }> = [];
  const logsStatusBars: Array<{ focusCommand: string; shown: boolean }> = [];
  const clipboardWrites: string[] = [];
  const executedCommands: unknown[][] = [];
  const codeLensSelectors: unknown[] = [];
  const apexLogEditorContextRegistrations: number[] = [];

  const vscodeStub = {
    version: '1.90.0',
    env: {
      appRoot: options.appRoot ?? '/usr/share/code',
      appName: 'Visual Studio Code',
      appHost: 'desktop',
      language: 'en',
      remoteName: undefined,
      uiKind: 1,
      clipboard: {
        writeText: async (value: string) => {
          clipboardWrites.push(value);
        }
      }
    },
    workspace: {
      workspaceFolders: options.salesforceProject ? [{ uri: { fsPath: options.salesforceProject.workspaceRoot } }] : [],
      onDidChangeConfiguration: () => createDisposable(),
      openTextDocument: async () => options.activeDocument
    },
    window: {
      tabGroups: { all: [] },
      activeTextEditor: options.activeDocument ? { document: options.activeDocument } : undefined,
      registerWebviewViewProvider: (viewId: string, _provider: unknown, options?: any) => {
        webviewProviderRegistrations.push({ viewId, options });
        return createDisposable();
      },
      showWarningMessage: async (message: string) => {
        warningMessages.push(message);
        return undefined;
      },
      showErrorMessage: async (message: string) => {
        errorMessages.push(message);
        return undefined;
      },
      showInformationMessage: async (message: string) => {
        infoMessages.push(message);
        return undefined;
      }
    },
    commands: {
      registerCommand: (command: string, handler: RegisteredCommand) => {
        commands.set(command, handler);
        return createDisposable();
      },
      executeCommand: async (...call: unknown[]) => void executedCommands.push(call)
    },
    languages: {
      registerCodeLensProvider: (selector: unknown) => {
        codeLensSelectors.push(selector);
        return createDisposable();
      }
    }
  };

  class FakeLogsViewProvider {
    public static viewType = 'electivus.apexLogViewer.logsView';
    private selectedOrg: string | undefined;

    constructor(_context: any) {
      this.selectedOrg = options.initialLogsSelectedOrg;
    }

    public hasResolvedView(): boolean {
      return options.logsViewResolved ?? false;
    }

    public getWebviewDiagnosticState() {
      return {
        surface: 'logs',
        hasHost: options.logsViewResolved ?? false,
        visible: options.logsViewResolved ?? false,
        ready: options.logsViewResolved ?? false
      };
    }

    public async refresh(): Promise<void> {
      logsRefreshCalls.push(1);
    }

    public async sendOrgs(): Promise<void> {}

    public setSelectedOrg(username?: string): void {
      this.selectedOrg = username;
    }

    public getSelectedOrg(): string | undefined {
      return this.selectedOrg;
    }

    public async tailLogs(): Promise<void> {
      logsTailCalls.push(1);
    }

    public dispose(): void {}
  }

  class FakeTailViewProvider {
    public static viewType = 'electivus.apexLogViewer.tailView';
    private selectedOrg: string | undefined;

    constructor(_context: any) {
      this.selectedOrg = options.initialTailSelectedOrg;
    }

    public getSelectedOrg(): string | undefined {
      return this.selectedOrg;
    }

    public getWebviewDiagnosticState() {
      return {
        surface: 'tail',
        hasHost: false,
        visible: false,
        ready: false
      };
    }

    public setSelectedOrg(username?: string): void {
      this.selectedOrg = username;
    }

    public async syncSelectedOrg(username?: string): Promise<void> {
      tailSyncSelectedOrgCalls.push(username);
      this.selectedOrg = username;
    }

    public async refreshViewState(): Promise<void> {
      tailRefreshViewStateCalls.push(1);
    }

    public dispose(): void {}
  }

  class FakeCodeLensProvider {}

  const extension = proxyquireStrict('../extension', {
    vscode: vscodeStub,
    './host/utils/editorTabs': proxyquireStrict('../host/utils/editorTabs', { vscode: vscodeStub }),
    './provider/SfLogsViewProvider': { SfLogsViewProvider: FakeLogsViewProvider },
    './provider/SfLogTailViewProvider': { SfLogTailViewProvider: FakeTailViewProvider },
    './provider/ApexLogCodeLensProvider': { ApexLogCodeLensProvider: FakeCodeLensProvider },
    './host/apexLogEditorContext': {
      registerApexLogEditorContext: () => {
        apexLogEditorContextRegistrations.push(1);
        return createDisposable();
      }
    },
    './host/logsStatusBar': {
      registerLogsStatusBar: (_source: unknown, focusCommand: string) => {
        const bar = { focusCommand, shown: false };
        logsStatusBars.push(bar);
        return {
          showForProject: () => void (bar.shown = true),
          dispose: () => undefined
        };
      }
    },
    './host/customLogsFeature': {
      registerCustomLogsFeature: (_context: unknown, logsSelectedOrg: () => string | undefined) => {
        customLogsRegistrations.push({ logsSelectedOrg });
        return {
          getWebviewDiagnosticStates: () => [{ surface: 'customLogs', hasHost: false, visible: false, ready: false }],
          dispose: () => undefined
        };
      }
    },
    './panel/LogViewerPanel': {
      LogViewerPanel: {
        initialize: () => undefined,
        activeLog: options.viewedLog,
        show: async (args: { logId: string; filePath: string }) => {
          logViewerShows.push(args);
        }
      }
    },
    './panel/ExecutionMapPanel': {
      ExecutionMapPanel: {
        initialize: () => undefined,
        show: async (args: { logId: string; filePath: string }) => {
          executionMapShows.push(args);
        }
      }
    },
    './panel/DebugFlagsPanel': {
      DebugFlagsPanel: {
        initialize: () => undefined
      }
    },
    './panel/LogsEditorPanel': {
      LogsEditorPanel: {
        initialize: () => undefined,
        getDiagnosticState: () => ({
          surface: 'logs',
          hasHost: true,
          ready: true,
          disposed: false,
          contentMounted: true,
          mountSequence: 7,
          mountTimerActive: false,
          readyTimerActive: false,
          needsReplayOnVisible: false,
          snapshots: {}
        }),
        show: async (options?: { selectedOrg?: string }) => {
          logsEditorShows.push(options ?? {});
        }
      }
    },
    './panel/TailEditorPanel': {
      TailEditorPanel: {
        initialize: () => undefined,
        getDiagnosticState: () => undefined,
        show: async (options?: { selectedOrg?: string }) => {
          tailEditorShows.push(options ?? {});
        }
      }
    },
    './host/salesforce/http': {
      setApiVersion: (value?: string) => {
        if (value) {
          setApiVersionCalls.push(value);
        }
      },
      getApiVersion: () => '64.0',
      clearListCache: () => undefined
    },
    './host/utils/logger': {
      logInfo: () => undefined,
      logWarn: () => undefined,
      logError: () => undefined,
      getRecentLogEntries: () => [{ timestamp: '2026-04-29T12:00:00.000Z', level: 'warn', message: 'sample warn' }],
      showOutput: () => undefined,
      setTraceEnabled: () => undefined,
      disposeLogger: () => undefined
    },
    './host/utils/localize': {
      localize: (_key: string, defaultValue: string, ...args: Array<string | number>) =>
        defaultValue.replace(/\{(\d+)\}/g, (_match: string, index: string) => String(args[Number(index)] ?? ''))
    },
    './shared/telemetry': {
      activateTelemetry: () => undefined,
      safeSendEvent: (name: string, props?: Record<string, string>, measurements?: Record<string, number>) => {
        events.push({ name, props, measurements });
      },
      safeSendException: () => undefined,
      disposeTelemetry: () => undefined
    },
    './host/utils/cacheManager': options.cacheManagerModule ?? {
      CacheManager: {
        init: () => undefined,
        clearExpired: options.clearExpiredCache ?? (async () => undefined),
        delete: async () => undefined
      }
    },
    './host/utils/config': {
      getBooleanConfig: (_key: string, fallback: boolean) => fallback,
      affectsConfiguration: () => false
    },
    './host/utils/error': {
      getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error))
    },
    './runtime/runtimeClient': {
      runtimeClient: {
        orgList: async ({ forceRefresh = false }: { forceRefresh?: boolean } = {}) => {
          orgListCalls.push(forceRefresh);
          return options.orgs ?? [];
        },
        getOrgAuth: async ({ username }: { username?: string } = {}) => {
          getOrgAuthCalls.push(username);
          return { username };
        }
      }
    },
    './host/utils/workspace': {
      findSalesforceProjectInfo: options.findSalesforceProjectInfo ?? (async () => options.salesforceProject),
      isApexLogDocument: () => options.isApexLogDocument ?? true,
      getLogIdFromLogFilePath: () => options.logId
    }
  });

  return {
    extension,
    commands,
    events,
    setApiVersionCalls,
    timeoutCallbacks,
    orgListCalls,
    getOrgAuthCalls,
    logViewerShows,
    executionMapShows,
    infoMessages,
    warningMessages,
    errorMessages,
    logsEditorShows,
    tailEditorShows,
    tailSyncSelectedOrgCalls,
    tailRefreshViewStateCalls,
    logsTailCalls,
    logsRefreshCalls,
    webviewProviderRegistrations,
    customLogsRegistrations,
    logsStatusBars,
    clipboardWrites,
    executedCommands,
    codeLensSelectors,
    apexLogEditorContextRegistrations
  };
}

const realSetTimeout = globalThis.setTimeout;

async function recordingTimeouts(
  timeoutCallbacks: Array<() => Promise<void> | void>,
  run: () => Promise<void> | void
): Promise<void> {
  (globalThis as any).setTimeout = (callback: () => Promise<void> | void, ...rest: unknown[]) => {
    timeoutCallbacks.push(callback);
    return (realSetTimeout as any)(callback, ...rest);
  };
  try {
    await run();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
}

suite('extension activation gating', () => {
  test('the setTimeout stub hands back a timer that host code can unref', async () => {
    await recordingTimeouts([], () => {
      assert.doesNotThrow(() =>
        setTimeout(() => undefined, 0)
          .unref()
          .ref()
          .hasRef()
      );
    });
  });

  test('keeps on-demand commands available without a Salesforce project and skips project preload', async () => {
    const filePath = path.join(process.cwd(), 'tmp', 'standalone.log');
    const activeDocument = {
      isClosed: false,
      uri: { scheme: 'file', fsPath: filePath },
      fileName: filePath
    };
    const harness = createExtensionHarness({
      activeDocument,
      logId: '07L000000000123'
    });
    await recordingTimeouts(harness.timeoutCallbacks, async () => {
      const exports = await harness.extension.activate(createContext());
      await exports.whenProjectReady();
    });

    assert.deepEqual(harness.setApiVersionCalls, []);
    assert.equal(harness.timeoutCallbacks.length, 0, 'should not schedule CLI preload outside Salesforce projects');
    assert.ok(harness.commands.has('electivus.apexLogViewer.logs.refresh'), 'refresh command should stay registered');
    assert.ok(
      harness.commands.has('electivus.apexLogViewer.logs.openEditor'),
      'open logs editor command should stay registered'
    );
    assert.ok(
      harness.commands.has('electivus.apexLogViewer.tail.openEditor'),
      'open tail editor command should stay registered'
    );
    assert.ok(
      harness.commands.has('electivus.apexLogViewer.log.openViewer'),
      'open log viewer command should stay registered'
    );
    assert.equal(
      harness.customLogsRegistrations.length,
      1,
      'activation hands Custom Logs to its setting-gated feature'
    );
    for (const command of ['refresh', 'openEditor', 'configure']) {
      assert.ok(
        !harness.commands.has(`electivus.apexLogViewer.customLogs.${command}`),
        `activation itself must not register the experimental custom logs ${command} command`
      );
    }

    const activationEvent = harness.events.find(event => event.name === 'extension.activate');
    assert.equal(activationEvent?.props?.hasSalesforceProject, 'false');
    assert.deepEqual(harness.logsStatusBars, [
      { focusCommand: 'electivus.apexLogViewer.logsView.focus', shown: false }
    ]);

    await harness.commands.get('electivus.apexLogViewer.log.openViewer')!();

    assert.deepEqual(harness.logViewerShows, [{ logId: '07L000000000123', filePath }]);
    assert.deepEqual(harness.executionMapShows, []);

    await harness.commands.get('electivus.apexLogViewer.log.openMap')!();

    assert.deepEqual(harness.executionMapShows, [{ logId: '07L000000000123', filePath }]);
    assert.equal(harness.logViewerShows.length, 1);
    assert.deepEqual(harness.warningMessages, []);
    assert.deepEqual(harness.errorMessages, []);
  });

  test('the Execution Map command takes the log of the Log Viewer that has the focus', async () => {
    const viewedLog = { logId: '07L000000000456', filePath: path.join(process.cwd(), 'tmp', 'viewed.log') };
    const harness = createExtensionHarness({ viewedLog });
    await harness.extension.activate(createContext());

    await harness.commands.get('electivus.apexLogViewer.log.openMap')!();

    assert.deepEqual(harness.executionMapShows, [viewedLog]);
    assert.deepEqual(harness.warningMessages, []);
  });

  test('the Execution Map command opens nothing and warns when the active document is not an Apex log', async () => {
    const filePath = path.join(process.cwd(), 'tmp', 'server.log');
    const harness = createExtensionHarness({
      activeDocument: { isClosed: false, uri: { scheme: 'file', fsPath: filePath }, fileName: filePath },
      isApexLogDocument: false
    });
    await harness.extension.activate(createContext());

    await harness.commands.get('electivus.apexLogViewer.log.openMap')!();

    assert.deepEqual(harness.executionMapShows, []);
    assert.deepEqual(harness.warningMessages, [
      'Electivus Apex Logs: The active document is not recognized as a Salesforce Apex log.'
    ]);
  });

  test('applies sourceApiVersion without scheduling CLI preload when a Salesforce project is present', async () => {
    const harness = createExtensionHarness({
      salesforceProject: {
        workspaceRoot: path.join(process.cwd(), 'workspace-salesforce'),
        projectFilePath: path.join(process.cwd(), 'workspace-salesforce', 'sfdx-project.json'),
        sourceApiVersion: '60.0'
      },
      orgs: [{ username: 'first@example.com' }, { username: 'default@example.com', isDefaultUsername: true }]
    });
    await recordingTimeouts(harness.timeoutCallbacks, async () => {
      const exports = await harness.extension.activate(createContext());
      await exports.whenProjectReady();
    });

    assert.deepEqual(harness.setApiVersionCalls, ['60.0']);
    assert.equal(harness.timeoutCallbacks.length, 0, 'the autonomous extension should not preload the Salesforce CLI');

    const activationEvent = harness.events.find(event => event.name === 'extension.activate');
    assert.equal(activationEvent?.props?.hasSalesforceProject, 'true');
    assert.equal(harness.logsStatusBars[0]?.shown, true, 'a Salesforce project shows the Logs status item');

    assert.deepEqual(harness.orgListCalls, []);
  });

  test('activation forgets the org access tokens earlier releases kept in global state, expired or not', async () => {
    const stored = new Map<string, unknown>();
    const globalState = {
      get: (key: string, fallback?: unknown) => (stored.has(key) ? stored.get(key) : fallback),
      update: async (key: string, value: unknown) => {
        if (value === undefined) stored.delete(key);
        else stored.set(key, value);
      },
      keys: () => [...stored.keys()]
    };
    const hourFromNow = Date.now() + 3_600_000;
    const auth = {
      accessToken: 'token-stored-by-an-earlier-release',
      instanceUrl: 'https://example.my.salesforce.com'
    };
    stored.set('cli:orgAuth:live@example.com', { value: auth, expiresAt: hourFromNow });
    stored.set('cli:orgAuth:expired@example.com', { value: auth, expiresAt: Date.now() - 1 });
    stored.set('cli:orgAuth:unindexed@example.com', { value: auth, expiresAt: hourFromNow });
    stored.set('cli:debugLevels:live@example.com', { value: ['ALV_DEBUG'], expiresAt: hourFromNow });
    stored.set('__cacheKeys', [
      'cli:orgAuth:live@example.com',
      'cli:orgAuth:expired@example.com',
      'cli:debugLevels:live@example.com'
    ]);
    const harness = createExtensionHarness({
      cacheManagerModule: require('../host/utils/cacheManager')
    });

    const exports = await harness.extension.activate({ subscriptions: [], globalState } as any);
    await exports.whenProjectReady();

    assert.deepEqual(
      [...stored.keys()].filter(key => key.startsWith('cli:orgAuth:')),
      [],
      'no stored org token survives activation'
    );
    assert.ok(stored.has('cli:debugLevels:live@example.com'), 'other live cache entries stay');
    assert.deepEqual(stored.get('__cacheKeys'), ['cli:debugLevels:live@example.com']);
  });

  test('activation goes on when global state refuses to remove a stored org token', async () => {
    const stored = new Map<string, unknown>([
      [
        'cli:orgAuth:live@example.com',
        { value: { accessToken: 'token-stored-earlier' }, expiresAt: Date.now() + 3_600_000 }
      ],
      ['__cacheKeys', ['cli:orgAuth:live@example.com']]
    ]);
    const refused: string[] = [];
    const globalState = {
      get: (key: string, fallback?: unknown) => (stored.has(key) ? stored.get(key) : fallback),
      update: async (key: string, value: unknown) => {
        if (key.startsWith('cli:orgAuth:')) {
          refused.push(key);
          throw new Error('global state storage is unavailable');
        }
        if (value === undefined) stored.delete(key);
        else stored.set(key, value);
      },
      keys: () => [...stored.keys()]
    };
    const harness = createExtensionHarness({ cacheManagerModule: require('../host/utils/cacheManager') });

    const exports = await harness.extension.activate({ subscriptions: [], globalState } as any);
    await exports.whenProjectReady();

    assert.deepEqual(refused, ['cli:orgAuth:live@example.com'], 'the purge tried to remove the stored token');
    assert.ok(harness.commands.has('electivus.apexLogViewer.logs.refresh'), 'commands are registered');
    assert.deepEqual(
      harness.webviewProviderRegistrations.map(registration => registration.viewId),
      ['electivus.apexLogViewer.logsView', 'electivus.apexLogViewer.tailView']
    );
    assert.equal(harness.events.find(event => event.name === 'extension.activate')?.props?.outcome, 'ok');
  });

  test('registers views and commands before project detection and the cache cleanup finish', async () => {
    const pending = new Promise<never>(() => undefined);
    const harness = createExtensionHarness({
      salesforceProject: {
        workspaceRoot: path.join(process.cwd(), 'workspace-salesforce'),
        projectFilePath: path.join(process.cwd(), 'workspace-salesforce', 'sfdx-project.json'),
        sourceApiVersion: '60.0'
      },
      findSalesforceProjectInfo: () => pending,
      clearExpiredCache: () => pending
    });

    const activation = harness.extension.activate(createContext());
    const settled = await Promise.race([
      Promise.resolve(activation).then(() => 'activated'),
      new Promise(resolve => setImmediate(() => resolve('pending')))
    ]);

    assert.equal(settled, 'activated', 'activate must not wait for project detection or the cache cleanup');
    assert.deepEqual(
      harness.webviewProviderRegistrations.map(registration => registration.viewId),
      ['electivus.apexLogViewer.logsView', 'electivus.apexLogViewer.tailView']
    );
    for (const command of [
      'electivus.apexLogViewer.logs.refresh',
      'electivus.apexLogViewer.org.select',
      'electivus.apexLogViewer.tail.start',
      'electivus.apexLogViewer.logs.openEditor',
      'electivus.apexLogViewer.tail.openEditor',
      'electivus.apexLogViewer.log.openViewer',
      'electivus.apexLogViewer.output.show',
      'electivus.apexLogViewer.diagnostics.copy'
    ]) {
      assert.ok(harness.commands.has(command), `${command} should be registered while detection is pending`);
    }
    assert.deepEqual(harness.setApiVersionCalls, [], 'the API version arrives with project detection');
    assert.equal(
      harness.events.find(event => event.name === 'extension.activate'),
      undefined,
      'the activation event waits for project detection, which it reports'
    );
  });

  test('applies sourceApiVersion when project detection finishes after registration', async () => {
    let resolveProject!: (value: unknown) => void;
    const harness = createExtensionHarness({
      findSalesforceProjectInfo: () =>
        new Promise(resolve => {
          resolveProject = resolve;
        })
    });

    const exports = await harness.extension.activate(createContext());
    assert.ok(harness.commands.has('electivus.apexLogViewer.logs.refresh'));
    assert.deepEqual(harness.setApiVersionCalls, []);

    resolveProject({
      workspaceRoot: path.join(process.cwd(), 'workspace-salesforce'),
      projectFilePath: path.join(process.cwd(), 'workspace-salesforce', 'sfdx-project.json'),
      sourceApiVersion: '61.0'
    });
    await exports.whenProjectReady();

    assert.deepEqual(harness.setApiVersionCalls, ['61.0']);
    const activationEvent = harness.events.find(event => event.name === 'extension.activate');
    assert.equal(activationEvent?.props?.hasSalesforceProject, 'true');
    assert.equal(typeof activationEvent?.measurements?.durationMs, 'number');
    assert.equal(typeof activationEvent?.measurements?.registrationMs, 'number');
    assert.ok(
      activationEvent!.measurements!.registrationMs! <= activationEvent!.measurements!.durationMs!,
      'registration finishes within the activation span'
    );

    await harness.commands.get('electivus.apexLogViewer.diagnostics.copy')!();
    assert.ok(
      harness.clipboardWrites[0]?.includes('"sourceApiVersion": "61.0"'),
      'diagnostics report the project detected after registration'
    );
  });

  test('syncs the selected logs org into tail before refreshing the tail view', async () => {
    const harness = createExtensionHarness({
      initialLogsSelectedOrg: 'worker@example.com',
      initialTailSelectedOrg: 'other@example.com'
    });

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.tail.start')!();

    assert.deepEqual(harness.tailSyncSelectedOrgCalls, ['worker@example.com']);
    assert.equal(harness.logsTailCalls.length, 1, 'should open the tail view once');
    assert.equal(harness.tailRefreshViewStateCalls.length, 1, 'should refresh tail after syncing the org');
  });

  test('refresh command emits duration telemetry after it completes', async () => {
    const harness = createExtensionHarness({ logsViewResolved: true });

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.logs.refresh')!();

    assert.equal(harness.logsRefreshCalls.length, 1, 'should refresh an already resolved logs view');
    const refreshEvent = harness.events.find(event => event.name === 'command.refresh');
    assert.deepEqual(refreshEvent?.props, { outcome: 'invoked' });
    assert.equal(typeof refreshEvent?.measurements?.durationMs, 'number');
  });

  test('refresh command reveals the Logs view through its focus command and leaves the focus where it is', async () => {
    const harness = createExtensionHarness({});

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.logs.refresh')!();

    assert.deepEqual(harness.executedCommands, [['electivus.apexLogViewer.logsView.focus', { preserveFocus: true }]]);
  });

  test('refresh command skips provider.refresh until the logs view has resolved', async () => {
    const harness = createExtensionHarness({});

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.logs.refresh')!();

    assert.equal(harness.logsRefreshCalls.length, 0, 'should not refresh before the logs view resolves');
    const refreshEvent = harness.events.find(event => event.name === 'command.refresh');
    assert.deepEqual(refreshEvent?.props, { outcome: 'invoked' });
    assert.equal(typeof refreshEvent?.measurements?.durationMs, 'number');
  });

  test('offers Open in Apex Log Viewer for Apex logs that open in the Log language mode', async () => {
    const harness = createExtensionHarness({});

    await harness.extension.activate(createContext());

    assert.deepEqual(harness.codeLensSelectors, [
      [
        { scheme: 'file', language: 'apexlog' },
        { scheme: 'file', language: 'log' }
      ]
    ]);
    assert.equal(harness.apexLogEditorContextRegistrations.length, 1, 'the editor-title button needs its context key');
  });

  test('registers retained sidebar webviews', async () => {
    const harness = createExtensionHarness({});

    await harness.extension.activate(createContext());

    assert.deepEqual(
      harness.webviewProviderRegistrations.map(registration => ({
        viewId: registration.viewId,
        retainContextWhenHidden: registration.options?.webviewOptions?.retainContextWhenHidden
      })),
      [
        { viewId: 'electivus.apexLogViewer.logsView', retainContextWhenHidden: true },
        { viewId: 'electivus.apexLogViewer.tailView', retainContextWhenHidden: true }
      ]
    );
  });

  test('lets the Custom Logs feature follow the org of the Logs panel and report its webviews in diagnostics', async () => {
    const harness = createExtensionHarness({ initialLogsSelectedOrg: 'worker@example.com' });

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.diagnostics.copy')!();

    assert.equal(harness.customLogsRegistrations[0]?.logsSelectedOrg(), 'worker@example.com');
    assert.ok(
      harness.clipboardWrites[0]?.includes('"customLogs"'),
      'the diagnostics package lists the Custom Logs view'
    );
  });

  test('copy diagnostics command writes a markdown package with json evidence', async () => {
    const harness = createExtensionHarness({ logsViewResolved: true });

    await harness.extension.activate(createContext());
    await harness.commands.get('electivus.apexLogViewer.diagnostics.copy')!();

    const copied = harness.clipboardWrites[0] ?? '';
    assert.ok(copied.includes('# Electivus Apex Logs Diagnostics'), 'should copy a markdown diagnostics package');
    assert.ok(copied.includes('```json'), 'should include machine-readable JSON');
    assert.ok(copied.includes('"logs"'), 'should include logs provider state');
    assert.ok(
      copied.includes('- logs: ready=true, mounted=true, host=attached, visible=undefined, mountSequence=7'),
      'should include active editor panel provider state without a legacy host discriminator'
    );
    assert.ok(!copied.includes('"hostKind"'), 'should not emit the removed host discriminator');
    assert.ok(copied.includes('sample warn'), 'should include recent extension output entries');
  });
});
