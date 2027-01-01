import {
  findRelatedLogs,
  readStoredLogStart,
  type ApexLogLifecycleEvent,
  type RelatedLogs,
  type StoredLogStart
} from '@alv/core';
import * as vscode from 'vscode';
import { promises as fs, type Stats } from 'fs';
import * as path from 'path';
import { buildWebviewHtml } from '../host/utils/webviewHtml';
import { createEditorWebviewPanel } from '../host/utils/editorTabs';
import { logInfo, logWarn } from '../host/utils/logger';
import { recordInboundMessage } from '../host/utils/responsiveness';
import { getErrorMessage } from '../host/utils/error';
import { getDownloadConcurrency } from '../host/utils/configManager';
import { localize } from '../host/utils/localize';
import { runtimeClient } from '../runtime/runtimeClient';
import { safeSendEvent } from '../shared/telemetry';
import {
  parseExecutionMapFromWebviewMessage,
  type ExecutionMapLog,
  type ExecutionMapToWebviewMessage
} from '../shared/executionMapMessages';

type LogFile = Readonly<{ logId: string; filePath: string }>;
type OpenLog = (log: LogFile) => Promise<void>;

type OpenedLog = Readonly<{ stats: Stats; start: StoredLogStart | undefined }>;

function rootMessage(error: unknown): string {
  const message = getErrorMessage(error instanceof Error && error.cause instanceof Error ? error.cause : error);
  return /[.!?]$/.test(message) ? message : `${message}.`;
}

export class ExecutionMapPanel {
  private static context: vscode.ExtensionContext | undefined;
  private static openLog: OpenLog | undefined;
  private static readonly panels = new Map<string, ExecutionMapPanel>();

  static initialize(context: vscode.ExtensionContext, openLog: OpenLog): void {
    this.context = context;
    this.openLog = openLog;
  }

  static async show(log: LogFile): Promise<void> {
    const { context, openLog } = this;
    if (!context || !openLog) {
      throw new Error('The Execution Map is not available before the extension activates.');
    }
    let opened: OpenedLog;
    try {
      opened = { stats: await fs.stat(log.filePath), start: await readStoredLogStart(log.filePath) };
    } catch (err) {
      const msg = getErrorMessage(err);
      logWarn('ExecutionMapPanel: failed reading log file ->', msg);
      safeSendEvent('executionMap.open', { outcome: 'error' });
      void vscode.window.showErrorMessage(localize('logViewer.readFailed', 'Failed to read Apex log: {0}', msg));
      return;
    }

    const existing = this.panels.get(log.filePath);
    if (existing) {
      existing.update(opened);
      existing.panel.reveal(undefined, true);
    } else {
      this.panels.set(log.filePath, new ExecutionMapPanel(context, openLog, log, opened));
    }
    safeSendEvent('executionMap.open', { outcome: 'ok' });
    logInfo(`ExecutionMapPanel: ${existing ? 'revealed' : 'created'} panel for`, log.logId);
  }

  private readonly panel: vscode.WebviewPanel;
  private announced: ReadonlyMap<string, LogFile>;
  private ready = false;
  private disposed = false;
  private search = 0;
  private download: AbortController | undefined;
  /** On disk and in the org. A log that only the org had can reach the disk later, so a new search does not add to it. */
  private omitted = 0;

  private constructor(
    context: vscode.ExtensionContext,
    private readonly openLog: OpenLog,
    private readonly log: LogFile,
    private opened: OpenedLog
  ) {
    this.announced = new Map([[log.logId, log]]);
    const logFolders = opened.start?.dayFolders ?? [path.dirname(log.filePath)];
    this.panel = createEditorWebviewPanel(
      'executionMap',
      localize('executionMap.panelTitle', 'Execution Map: {0}', path.basename(log.filePath)),
      {
        viewColumn: vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active,
        preserveFocus: false
      },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        // Changing the roots later reloads the webview, so they hold every folder the search can announce a log of.
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, 'media'),
          ...logFolders.map(folder => vscode.Uri.file(folder))
        ]
      }
    );
    this.panel.webview.html = buildWebviewHtml(
      this.panel.webview,
      context.extensionUri,
      'executionMap.js',
      localize('executionMap.title', 'Execution Map')
    );
    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.download?.abort();
      ExecutionMapPanel.panels.delete(log.filePath);
    });
    this.panel.webview.onDidReceiveMessage(message => this.onMessage(message));
    context.subscriptions.push(this.panel);
  }

  private async onMessage(raw: unknown): Promise<void> {
    recordInboundMessage('executionMap', raw);
    const message = parseExecutionMapFromWebviewMessage(raw);
    if (!message || this.disposed) {
      return;
    }
    switch (message.type) {
      case 'executionMapReady':
        this.ready = true;
        await this.sendLogs();
        break;
      case 'executionMapOpenLog': {
        const log = this.announced.get(message.logId);
        if (!log) {
          logWarn('ExecutionMapPanel: ignored openLog for a log that was not announced');
          return;
        }
        await this.openLog(log);
        break;
      }
      case 'executionMapDownloadNearby':
        await this.downloadNearby();
        break;
    }
  }

  private update(opened: OpenedLog): void {
    this.opened = opened;
    if (this.ready) {
      void this.sendLogs();
    }
  }

  private async sendLogs(): Promise<void> {
    const { stats, start } = this.opened;
    this.post({
      type: 'executionMapInit',
      locale: vscode.env.language,
      opened: {
        logId: this.log.logId,
        fileName: path.basename(this.log.filePath),
        uri: this.resourceUri(this.log.filePath, `v=${stats.mtimeMs}`),
        sizeBytes: stats.size,
        startedAt: start?.startedAt ?? null
      }
    });
    if (!this.download) {
      await this.sendNearby();
    }
  }

  private async sendNearby(omittedInOrg?: number): Promise<void> {
    const search = ++this.search;
    const { download } = this;
    const { start } = this.opened;
    let related: RelatedLogs = { logs: [], omitted: 0 };
    try {
      if (start) {
        related = await findRelatedLogs(start);
      }
    } catch (err) {
      const msg = getErrorMessage(err);
      logWarn('ExecutionMapPanel: failed looking for nearby logs ->', msg);
      void vscode.window.showWarningMessage(
        localize('executionMap.nearbyFailed', 'Failed to look for the logs near this one: {0}', msg)
      );
    }
    if (this.disposed || download !== this.download || search !== this.search) {
      return;
    }
    this.omitted =
      omittedInOrg === undefined ? Math.max(related.omitted, this.omitted) : related.omitted + omittedInOrg;
    this.announced = new Map([...related.logs, this.log].map(log => [log.logId, log]));
    this.post({
      type: 'executionMapNearby',
      nearby: related.logs.map(({ logId, filePath, sizeBytes, startedAt }): ExecutionMapLog => ({
        logId,
        fileName: path.basename(filePath),
        uri: this.resourceUri(filePath),
        sizeBytes,
        startedAt
      })),
      omitted: this.omitted,
      canDownload: start !== undefined
    });
  }

  private async downloadNearby(): Promise<void> {
    const { start } = this.opened;
    if (this.download) {
      return;
    }
    const controller = new AbortController();
    this.download = controller;
    try {
      const omittedInOrg = start ? await this.downloadLogsNear(start, controller) : undefined;
      if (!this.disposed) {
        await this.sendNearby(omittedInOrg);
      }
    } finally {
      this.download = undefined;
    }
  }

  private async downloadLogsNear(opened: StoredLogStart, controller: AbortController): Promise<number | undefined> {
    try {
      const { downloaded, omitted, failures } = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: localize('executionMap.downloadTitle', 'Downloading the logs of the org near this one…'),
          cancellable: true
        },
        (progress, token) => {
          token.onCancellationRequested(() => controller.abort());
          let reported = 0;
          const observe = ({ operation, phase, completed = 0, total = 0 }: ApexLogLifecycleEvent): void => {
            if (operation !== 'download-related' || phase !== 'materializing' || total === 0) {
              return;
            }
            progress.report({
              increment: ((completed - reported) / total) * 100,
              message: localize('executionMap.downloadProgress', '{0} of {1} logs', completed, total)
            });
            reported = completed;
          };
          return runtimeClient.downloadRelatedLogs(
            { opened, concurrency: getDownloadConcurrency() },
            controller.signal,
            observe
          );
        }
      );
      const [failure] = failures;
      if (failure) {
        logWarn(`ExecutionMapPanel: failed downloading ${failures.length} nearby logs ->`, rootMessage(failure.error));
        void vscode.window.showWarningMessage(
          localize(
            'executionMap.downloadPartial',
            'Could not download {0} of the logs near this one: {1} Download again to get the missing ones.',
            failures.length,
            rootMessage(failure.error)
          )
        );
      } else {
        void vscode.window.showInformationMessage(
          downloaded === 0
            ? localize(
                'executionMap.downloadNone',
                'No more logs to download near this one, within the limits of the map.'
              )
            : localize('executionMap.downloadDone', 'Logs downloaded near this one: {0}.', downloaded)
        );
      }
      return omitted;
    } catch (err) {
      if (!controller.signal.aborted) {
        logWarn('ExecutionMapPanel: failed downloading nearby logs ->', rootMessage(err));
        void vscode.window.showErrorMessage(
          localize(
            'executionMap.downloadFailed',
            'Failed to download the logs near this one: {0} Check that the org is connected in the Salesforce CLI, and try again.',
            rootMessage(err)
          )
        );
      }
      return undefined;
    }
  }

  private post(message: ExecutionMapToWebviewMessage): void {
    void this.panel.webview.postMessage(message);
  }

  private resourceUri(filePath: string, query = ''): string {
    return this.panel.webview.asWebviewUri(vscode.Uri.file(filePath).with({ query })).toString();
  }
}
