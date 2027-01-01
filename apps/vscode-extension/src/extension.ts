import * as vscode from 'vscode';
import { SfLogsViewProvider } from './provider/SfLogsViewProvider';
import { SfLogTailViewProvider } from './provider/SfLogTailViewProvider';
import { WEBVIEW_SESSION_MOUNT_DELAY_MS, WEBVIEW_SESSION_READY_TIMEOUT_MS } from './provider/webviewSession';
import type { OrgItem } from './shared/types';
import * as path from 'path';
import { setApiVersion, getApiVersion, clearListCache } from './host/salesforce/http';
import { registerSalesforceProxy } from './host/salesforce/proxy';
import {
  logInfo,
  logWarn,
  logError,
  showOutput,
  setTraceEnabled,
  disposeLogger,
  getRecentLogEntries
} from './host/utils/logger';
import { localize } from './host/utils/localize';
import { activateTelemetry, safeSendEvent, safeSendException, disposeTelemetry } from './shared/telemetry';
import { startResponsivenessMonitor, stopResponsivenessMonitor } from './host/utils/responsiveness';
import { CacheManager } from './host/utils/cacheManager';
import { ExecutionMapPanel } from './panel/ExecutionMapPanel';
import { LogViewerPanel } from './panel/LogViewerPanel';
import { DebugFlagsPanel } from './panel/DebugFlagsPanel';
import { LogsEditorPanel } from './panel/LogsEditorPanel';
import { TailEditorPanel } from './panel/TailEditorPanel';
import { closeTabs, isEditorWebviewTab } from './host/utils/editorTabs';
import { registerCustomLogsFeature } from './host/customLogsFeature';
import { registerLogsStatusBar } from './host/logsStatusBar';
import { runtimeClient } from './runtime/runtimeClient';
import { getBooleanConfig, affectsConfiguration } from './host/utils/config';
import { getErrorMessage } from './host/utils/error';
import { findSalesforceProjectInfo, isApexLogDocument, getLogIdFromLogFilePath } from './host/utils/workspace';
import { ApexLogCodeLensProvider } from './provider/ApexLogCodeLensProvider';
import { registerApexLogEditorContext } from './host/apexLogEditorContext';
import { getWebviewDiagnosticEvents, type WebviewProviderDiagnosticState } from './shared/webviewDiagnostics';
import { formatDiagnosticsPackageMarkdown, type DiagnosticsPackage } from './shared/diagnosticsPackage';

interface OrgQuickPick extends vscode.QuickPickItem {
  username: string;
}

function getExtensionVersion(context: vscode.ExtensionContext): string {
  const packageJSON = (context as any).extension?.packageJSON ?? (context as any).extensionPackageJSON;
  return typeof packageJSON?.version === 'string' ? packageJSON.version : 'unknown';
}

type WebviewDiagnosticSource = () =>
  WebviewProviderDiagnosticState | readonly WebviewProviderDiagnosticState[] | undefined;

function buildDiagnosticsPackage(
  context: vscode.ExtensionContext,
  webviewSources: readonly WebviewDiagnosticSource[],
  salesforceProject: Awaited<ReturnType<typeof findSalesforceProjectInfo>>,
  generatedAt = new Date().toISOString()
): DiagnosticsPackage {
  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
  const providerStates = webviewSources.flatMap(source => source() ?? []);
  return {
    generatedAt,
    extension: {
      name: 'Electivus Apex Log Viewer',
      version: getExtensionVersion(context)
    },
    vscode: {
      version: vscode.version,
      appName: vscode.env.appName,
      appHost: (vscode.env as any).appHost,
      appRoot: (vscode.env as any).appRoot,
      language: vscode.env.language,
      remoteName: vscode.env.remoteName,
      uiKind: vscode.env.uiKind
    },
    process: {
      platform: process.platform,
      arch: process.arch,
      versions: {
        node: process.versions.node,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        v8: process.versions.v8
      }
    },
    workspace: {
      hasWorkspace: workspaceFolders.length > 0,
      workspaceFolderCount: workspaceFolders.length,
      workspaceFolders: workspaceFolders.map(folder => folder.uri.fsPath),
      hasSalesforceProject: !!salesforceProject,
      salesforceProjectRoot: salesforceProject?.workspaceRoot,
      salesforceProjectFile: salesforceProject?.projectFilePath,
      sourceApiVersion: salesforceProject?.sourceApiVersion
    },
    webview: {
      retainContextWhenHidden: true,
      stableVisibilityDelayMs: WEBVIEW_SESSION_MOUNT_DELAY_MS,
      readyTimeoutMs: WEBVIEW_SESSION_READY_TIMEOUT_MS,
      providers: providerStates,
      events: getWebviewDiagnosticEvents()
    },
    recentLogs: getRecentLogEntries()
  };
}

async function initializePersistentCache(context: vscode.ExtensionContext): Promise<void> {
  CacheManager.init(context.globalState);
  await CacheManager.clearExpired();
}

async function openApexLog(
  command: 'openViewer' | 'openMap',
  uri: vscode.Uri | undefined,
  show: (log: { logId: string; filePath: string }) => Promise<void>
): Promise<void> {
  try {
    const doc = uri ? await vscode.workspace.openTextDocument(uri) : vscode.window.activeTextEditor?.document;
    if (!doc || doc.isClosed) {
      void vscode.window.showWarningMessage(
        localize('openLogInViewer.noDocument', 'Electivus Apex Logs: No Apex log is active.')
      );
      return;
    }
    if (doc.uri.scheme !== 'file' || !doc.uri.fsPath) {
      void vscode.window.showWarningMessage(
        localize(
          'openLogInViewer.unsupportedScheme',
          'Electivus Apex Logs: Unable to open Apex logs from this location.'
        )
      );
      return;
    }
    if (!isApexLogDocument(doc)) {
      void vscode.window.showWarningMessage(
        localize(
          'openLogInViewer.notApex',
          'Electivus Apex Logs: The active document is not recognized as a Salesforce Apex log.'
        )
      );
      return;
    }
    const filePath = doc.uri.fsPath;
    const logId = getLogIdFromLogFilePath(filePath) ?? path.parse(filePath).name;
    await show({ logId, filePath });
    logInfo(`Command electivus.apexLogViewer.log.${command} opened`, logId);
  } catch (e) {
    const msg = getErrorMessage(e);
    logWarn(`Command electivus.apexLogViewer.log.${command} failed ->`, msg);
    void vscode.window.showErrorMessage(localize('openLogInViewer.failed', 'Failed to open Apex log: {0}', msg));
  }
}

type SalesforceProjectInfo = Awaited<ReturnType<typeof findSalesforceProjectInfo>>;

export interface ExtensionExports {
  getApiVersion: typeof getApiVersion;
  /** Resolves once project detection, the `sourceApiVersion` setup and the cache cleanup have finished. */
  whenProjectReady: () => Promise<void>;
}

/**
 * Registers every view, command and listener before anything is awaited. A file read or a
 * `globalState` round trip can queue for seconds in a busy extension host, and until registration
 * runs the views have no provider and the commands do not exist. Project detection, the
 * `sourceApiVersion` setup and the expired-cache cleanup run afterwards in the background; requests
 * read the API version when they are made, so they pick it up once it is set.
 */
export function activate(context: vscode.ExtensionContext): ExtensionExports {
  const activationStart = Date.now();
  closeTabs(tab => isEditorWebviewTab(tab, 'activation'));
  LogViewerPanel.initialize(context);
  ExecutionMapPanel.initialize(context, log => LogViewerPanel.show(log));
  DebugFlagsPanel.initialize(context);
  LogsEditorPanel.initialize(context);
  TailEditorPanel.initialize(context);
  // Init TTL cache (best-effort; no-op if unavailable). The expired-entry cleanup runs in the background.
  try {
    CacheManager.init(context.globalState);
  } catch {}
  try {
    clearListCache();
  } catch {}
  // Initialize telemetry (no-op if no key/conn configured)
  try {
    activateTelemetry(context);
  } catch {
    // ignore telemetry init errors
  }
  try {
    startResponsivenessMonitor();
  } catch {}
  // Keep Salesforce SDKs and CLI helpers from attempting on-disk log files inside the VS Code host.
  try {
    if (!process.env.SF_DISABLE_LOG_FILE) process.env.SF_DISABLE_LOG_FILE = 'true';
    if (!process.env.SFDX_DISABLE_LOG_FILE) process.env.SFDX_DISABLE_LOG_FILE = 'true';
  } catch (e) {
    const msg = getErrorMessage(e);
    logWarn('Failed to set disable log file env vars ->', msg);
  }
  logInfo('Activating Electivus Apex Log Viewer extension…');
  // Configure trace logging from settings
  try {
    const trace = getBooleanConfig('electivus.apexLogViewer.logging.trace', false);
    setTraceEnabled(trace);
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(e => {
        if (affectsConfiguration(e, 'electivus.apexLogViewer.logging.trace')) {
          const next = getBooleanConfig('electivus.apexLogViewer.logging.trace', false);
          setTraceEnabled(next);
        }
      })
    );
  } catch (e) {
    const msg = getErrorMessage(e);
    logWarn('Failed to configure trace logging ->', msg);
  }
  try {
    context.subscriptions.push(registerSalesforceProxy());
  } catch (e) {
    logWarn('Failed to apply the proxy settings ->', getErrorMessage(e));
  }
  // Set by project detection below, once registration is done.
  let salesforceProject: SalesforceProjectInfo = undefined;
  const provider = new SfLogsViewProvider(context);
  context.subscriptions.push(
    provider,
    vscode.window.registerWebviewViewProvider(SfLogsViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  // Register Tail view provider
  const tailProvider = new SfLogTailViewProvider(context);
  context.subscriptions.push(
    tailProvider,
    vscode.window.registerWebviewViewProvider(SfLogTailViewProvider.viewType, tailProvider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  const logsStatusBar = registerLogsStatusBar(provider, `${SfLogsViewProvider.viewType}.focus`);
  context.subscriptions.push(logsStatusBar);

  // Custom Logs is experimental: its view provider, watcher and commands exist only while its setting is on.
  const customLogs = registerCustomLogsFeature(context, () => provider.getSelectedOrg());
  context.subscriptions.push(customLogs);

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.logs.refresh', async () => {
      const t0 = Date.now();
      const viewAlreadyResolved = provider.hasResolvedView();
      try {
        // A refresh asks for data, not for the keyboard. Moving the focus into a webview that is still loading also
        // drops the next key press.
        await vscode.commands.executeCommand(`${SfLogsViewProvider.viewType}.focus`, { preserveFocus: true });
      } catch (e) {
        logWarn('Command electivus.apexLogViewer.logs.refresh: failed to open logs view ->', getErrorMessage(e));
      }
      // The logs webview runs an initial refresh when it posts the "ready" message.
      // Avoid triggering a second refresh (and duplicate notifications) on the first open.
      try {
        if (viewAlreadyResolved) {
          await provider.refresh();
        }
      } finally {
        try {
          safeSendEvent('command.refresh', { outcome: 'invoked' }, { durationMs: Date.now() - t0 });
        } catch {}
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.org.select', async () => {
      logInfo('Command electivus.apexLogViewer.org.select invoked. Listing orgs…');
      try {
        const orgs: OrgItem[] = await runtimeClient.orgList({ forceRefresh: true });
        const items: OrgQuickPick[] = orgs.map(o => ({
          label: o.alias ?? o.username,
          detail: o.instanceUrl || undefined,
          username: o.username
        }));
        const picked = await vscode.window.showQuickPick<OrgQuickPick>(items, {
          placeHolder: localize('selectOrgPlaceholder', 'Select an authenticated org')
        });
        if (!picked) {
          logInfo('Select org cancelled.');
          safeSendEvent('command.selectOrg', { outcome: 'cancel' });
          return;
        }
        const username = picked.username;
        provider.setSelectedOrg(username);
        logInfo('Selected org:', username);
        const count = orgs.length;
        const bucket = count === 0 ? '0' : count === 1 ? '1' : count <= 5 ? '2-5' : count <= 10 ? '6-10' : '10+';
        const hasDefault = String(orgs.some(o => o.isDefaultUsername));
        safeSendEvent('command.selectOrg', { outcome: 'picked', orgs: bucket, hasDefault });
        await provider.sendOrgs();
        await provider.refresh();
      } catch (e) {
        const msg = getErrorMessage(e);
        logError('Failed listing orgs ->', msg);
        vscode.window.showErrorMessage(localize('selectOrgError', 'Electivus Apex Logs: Failed to list orgs'));
        // Do not send raw error messages to telemetry; use a coarse code instead
        safeSendException('command.selectOrg', { code: 'LIST_ORGS_FAILED' });
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.tail.start', async () => {
      logInfo('Command electivus.apexLogViewer.tail.start invoked. Opening the Tail view.');
      safeSendEvent('command.tail', { outcome: 'invoked' });
      try {
        await tailProvider.syncSelectedOrg(provider.getSelectedOrg());
        await provider.tailLogs();
        await tailProvider.refreshViewState();
      } catch (e) {
        logWarn('Command electivus.apexLogViewer.tail.start: failed to open tail view ->', getErrorMessage(e));
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.logs.openEditor', async () => {
      safeSendEvent('command.openLogsEditor', { outcome: 'invoked' });
      try {
        await LogsEditorPanel.show({ selectedOrg: provider.getSelectedOrg() });
      } catch (e) {
        logWarn('Command electivus.apexLogViewer.logs.openEditor failed ->', getErrorMessage(e));
        safeSendEvent('command.openLogsEditor', { outcome: 'error' });
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.tail.openEditor', async () => {
      safeSendEvent('command.openTailEditor', { outcome: 'invoked' });
      try {
        await TailEditorPanel.show({ selectedOrg: tailProvider.getSelectedOrg() ?? provider.getSelectedOrg() });
      } catch (e) {
        logWarn('Command electivus.apexLogViewer.tail.openEditor failed ->', getErrorMessage(e));
        safeSendEvent('command.openTailEditor', { outcome: 'error' });
      }
    })
  );

  const codeLensProvider = new ApexLogCodeLensProvider();
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      [
        { scheme: 'file', language: 'apexlog' },
        // VS Code's built-in Log language claims `.log`, so most Apex logs open as `log`; the provider checks the content.
        { scheme: 'file', language: 'log' }
      ],
      codeLensProvider
    ),
    codeLensProvider,
    registerApexLogEditorContext()
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.log.openViewer', async (uri?: vscode.Uri) => {
      safeSendEvent('command.openLogInViewer', { outcome: 'invoked' });
      await openApexLog('openViewer', uri, log => LogViewerPanel.show(log));
    }),
    vscode.commands.registerCommand('electivus.apexLogViewer.log.openMap', async (uri?: vscode.Uri) => {
      const viewed = uri ? undefined : LogViewerPanel.activeLog;
      if (viewed) {
        await ExecutionMapPanel.show(viewed);
        return;
      }
      await openApexLog('openMap', uri, log => ExecutionMapPanel.show(log));
    })
  );

  // Diagram and Call Tree features removed.

  // Convenience: command to show the output channel
  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.output.show', () => {
      safeSendEvent('command.showOutput', { outcome: 'invoked' });
      showOutput(true);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('electivus.apexLogViewer.diagnostics.copy', async () => {
      try {
        const diagnostics = buildDiagnosticsPackage(
          context,
          [
            () => provider.getWebviewDiagnosticState(),
            () => tailProvider.getWebviewDiagnosticState(),
            () => LogsEditorPanel.getDiagnosticState(),
            () => TailEditorPanel.getDiagnosticState(),
            () => customLogs.getWebviewDiagnosticStates()
          ],
          salesforceProject
        );
        const markdown = formatDiagnosticsPackageMarkdown(diagnostics);
        await vscode.env.clipboard.writeText(markdown);
        logInfo(
          'Diagnostics package copied to clipboard with',
          diagnostics.webview.events.length,
          'webview event(s) and',
          diagnostics.recentLogs.length,
          'log line(s).'
        );
        vscode.window.showInformationMessage(
          localize('diagnostics.copied', 'Electivus Apex Logs: diagnostics package copied to clipboard.')
        );
        safeSendEvent('command.copyDiagnostics', { outcome: 'ok' });
      } catch (e) {
        const msg = getErrorMessage(e);
        logWarn('Command electivus.apexLogViewer.diagnostics.copy failed ->', msg);
        vscode.window.showErrorMessage(
          localize('diagnostics.copyFailed', 'Electivus Apex Logs: failed to copy diagnostics: {0}', msg)
        );
        safeSendEvent('command.copyDiagnostics', { outcome: 'error' });
      }
    })
  );

  const registrationMs = Date.now() - activationStart;

  const projectDetected = (async () => {
    try {
      salesforceProject = await findSalesforceProjectInfo();
    } catch (e) {
      logWarn('Failed to detect the Salesforce project ->', getErrorMessage(e));
      return;
    }
    if (salesforceProject) {
      logsStatusBar.showForProject();
    }
    if (salesforceProject?.sourceApiVersion) {
      setApiVersion(salesforceProject.sourceApiVersion);
      logInfo('Detected sourceApiVersion from sfdx-project.json:', salesforceProject.sourceApiVersion);
    } else if (salesforceProject) {
      logInfo('Detected Salesforce project workspace at', salesforceProject.workspaceRoot);
    }
  })();
  const expiredCacheCleared = (async () => {
    try {
      await CacheManager.clearExpired();
    } catch {}
  })();
  const projectReady = Promise.all([projectDetected, expiredCacheCleared]).then(() => {
    // `durationMs` keeps covering activation up to project detection and the cache cleanup;
    // `registrationMs` is the part before views and commands exist.
    try {
      safeSendEvent(
        'extension.activate',
        {
          outcome: 'ok',
          hasWorkspace: String(!!vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0),
          hasSalesforceProject: String(!!salesforceProject)
        },
        { durationMs: Date.now() - activationStart, registrationMs }
      );
    } catch {}
  });

  // Return exports for tests and programmatic use
  return {
    getApiVersion,
    whenProjectReady: () => projectReady
  };
}

export async function deactivate() {
  // Ends the capture runs while the logger and the telemetry reporter are open, so each flushes, saves its
  // position and frees its lease.
  try {
    await runtimeClient.dispose();
  } catch (error) {
    logWarn('Failed to dispose the core ->', getErrorMessage(error));
  }
  // Flush the last window while the telemetry reporter is still open.
  stopResponsivenessMonitor();
  disposeLogger();
  await disposeTelemetry();
}

export const __test__ = {
  initializePersistentCache
};
