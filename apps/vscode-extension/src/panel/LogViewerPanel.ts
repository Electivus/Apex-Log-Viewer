import * as vscode from 'vscode';
import { promises as fs, type Stats } from 'fs';
import * as path from 'path';
import { buildWebviewHtml } from '../host/utils/webviewHtml';
import { createEditorWebviewPanel } from '../host/utils/editorTabs';
import { logInfo, logWarn } from '../host/utils/logger';
import { recordInboundMessage } from '../host/utils/responsiveness';
import { getErrorMessage } from '../host/utils/error';
import { localize } from '../host/utils/localize';
import { ExecutionMapPanel } from './ExecutionMapPanel';
import { summarizeLogFile } from '../host/services/logTriage';
import { normalizeLogTriageSummary, type LogDiagnostic } from '../shared/logTriage';
import {
  parseLogViewerFromWebviewMessage,
  type LogViewerToWebviewMessage,
  type LogViewerTriagePayload
} from '../shared/logViewerMessages';

interface ShowOptions {
  logId: string;
  filePath: string;
  signal?: AbortSignal;
}

export class LogViewerPanel {
  private static context: vscode.ExtensionContext | undefined;
  private static panels = new Map<string, LogViewerPanel>();

  static initialize(context: vscode.ExtensionContext): void {
    this.context = context;
  }

  static get activeLog(): { logId: string; filePath: string } | undefined {
    const active = [...this.panels.values()].find(({ panel }) => panel.active);
    return active && { logId: active.logId, filePath: active.filePath };
  }

  static async show(options: ShowOptions): Promise<void> {
    const extensionUri = this.context?.extensionUri;
    if (!extensionUri) {
      // Fallback to raw text document when running outside extension activation (e.g., unit tests)
      if (options.signal?.aborted) {
        return;
      }
      try {
        const uri = vscode.Uri.file(options.filePath);
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true });
      } catch (err) {
        const msg = getErrorMessage(err);
        logWarn('LogViewerPanel: fallback openTextDocument failed ->', msg);
        void vscode.window.showErrorMessage(localize('logViewer.openFailed', 'Failed to open Apex log: {0}', msg));
      }
      return;
    }

    if (options.signal?.aborted) {
      return;
    }

    let stats: Stats | undefined;
    try {
      stats = await fs.stat(options.filePath);
    } catch (err) {
      if ((options.signal as any)?.aborted) {
        return;
      }
      const msg = getErrorMessage(err);
      logWarn('LogViewerPanel: failed reading log file ->', msg);
      void vscode.window.showErrorMessage(localize('logViewer.readFailed', 'Failed to read Apex log: {0}', msg));
      return;
    }

    if (options.signal?.aborted) {
      return;
    }

    const key = options.filePath;
    const existing = this.panels.get(key);
    if (existing) {
      existing.update(stats);
      existing.reveal();
      logInfo('LogViewerPanel: revealed existing panel for', options.logId);
      return;
    }

    const panel = new LogViewerPanel(extensionUri, { ...options }, stats);
    this.panels.set(key, panel);
    logInfo('LogViewerPanel: created panel for', options.logId);
  }

  private panel: vscode.WebviewPanel;
  private readonly filePath: string;
  private readonly logId: string;
  private stats: Stats | undefined;
  private ready = false;
  private disposed = false;
  private cacheBust = Date.now();
  private triageRequest = 0;
  private triageRequested = false;

  private constructor(extensionUri: vscode.Uri, options: ShowOptions, stats: Stats | undefined) {
    this.logId = options.logId;
    this.filePath = options.filePath;
    this.stats = stats;

    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.Active;
    const logDirectoryUri = vscode.Uri.file(path.dirname(this.filePath));
    this.panel = createEditorWebviewPanel(
      'logViewer',
      this.buildTitle(),
      { viewColumn: column, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media'), logDirectoryUri]
      }
    );
    this.panel.webview.html = buildWebviewHtml(this.panel.webview, extensionUri, 'logViewer.js', 'Apex Log Viewer');

    this.panel.onDidDispose(() => this.dispose());
    this.panel.onDidChangeViewState(() => {
      if (this.panel.active) {
        this.panel.title = this.buildTitle();
      }
    });

    this.panel.webview.onDidReceiveMessage(message => this.onMessage(message));

    LogViewerPanel.context?.subscriptions.push(this.panel);
  }

  private buildTitle(): string {
    const fileName = path.basename(this.filePath);
    return `Apex Log: ${fileName}`;
  }

  private buildLogUri(): string {
    const resourceWithCacheBust = vscode.Uri.file(this.filePath).with({ query: `v=${this.cacheBust}` });
    return this.panel.webview.asWebviewUri(resourceWithCacheBust).toString();
  }

  private async onMessage(rawMessage: unknown): Promise<void> {
    recordInboundMessage('logViewer', rawMessage);
    const message = parseLogViewerFromWebviewMessage(rawMessage);
    if (!message || this.disposed) {
      return;
    }
    switch (message.type) {
      case 'logViewerReady':
        this.ready = true;
        this.postInit();
        this.requestTriageUpdate();
        break;
      case 'logViewerViewRaw':
        await this.viewRaw();
        break;
      case 'logViewerOpenMap':
        await ExecutionMapPanel.show({ logId: this.logId, filePath: this.filePath });
        break;
      case 'logViewerCopyText':
        if (typeof message.text === 'string' && message.text.length > 0) {
          try {
            await vscode.env.clipboard.writeText(message.text);
            logInfo('LogViewerPanel: copied text to clipboard');
          } catch (err) {
            logWarn('LogViewerPanel: copy failed ->', getErrorMessage(err));
          }
        }
        break;
    }
  }

  private async viewRaw(): Promise<void> {
    try {
      const uri = vscode.Uri.file(this.filePath);
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { preview: true });
      logInfo('LogViewerPanel: opened raw log for', this.logId);
    } catch (err) {
      const msg = getErrorMessage(err);
      logWarn('LogViewerPanel: viewRaw failed ->', msg);
      void vscode.window.showErrorMessage(localize('logViewer.rawFailed', 'Failed to open raw log: {0}', msg));
    }
  }

  private postInit(): void {
    if (!this.ready || this.disposed) {
      return;
    }
    const message: LogViewerToWebviewMessage = {
      type: 'logViewerInit',
      logId: this.logId,
      locale: vscode.env.language,
      fileName: path.basename(this.filePath),
      logUri: this.buildLogUri(),
      metadata: this.stats
        ? {
            sizeBytes: this.stats.size,
            modifiedAt: this.stats.mtime.toISOString()
          }
        : undefined
    };
    void this.panel.webview.postMessage(message);
  }

  private requestTriageUpdate(force = false): void {
    if (!this.ready || this.disposed) {
      return;
    }

    if (this.triageRequested && !force) {
      return;
    }

    const requestId = ++this.triageRequest;
    this.triageRequested = true;
    void this.loadTriage(requestId);
  }

  private async loadTriage(requestId: number): Promise<void> {
    const postUnavailableMessage = (): void => {
      void this.panel.webview.postMessage({
        type: 'logViewerTriageUpdate',
        logId: this.logId
      } as LogViewerToWebviewMessage);
    };

    try {
      const triage = await summarizeLogFile(this.filePath);
      if (!this.shouldPublishTriage(requestId)) {
        return;
      }

      const normalizedTriage = this.normalizeTriage(triage);
      if (!normalizedTriage) {
        postUnavailableMessage();
        return;
      }

      const message: LogViewerToWebviewMessage = {
        type: 'logViewerTriageUpdate',
        logId: this.logId,
        triage: normalizedTriage
      };
      void this.panel.webview.postMessage(message);
    } catch (err) {
      logWarn('LogViewerPanel: summarizeLogFile failed ->', getErrorMessage(err));
      if (!this.shouldPublishTriage(requestId)) {
        return;
      }
      postUnavailableMessage();
    } finally {
      if (this.triageRequest === requestId) {
        this.triageRequested = false;
      }
    }
  }

  private shouldPublishTriage(requestId: number): boolean {
    return (
      !this.disposed &&
      this.ready &&
      this.triageRequest === requestId &&
      LogViewerPanel.panels.get(this.filePath) === this
    );
  }

  private normalizeTriage(rawTriage: unknown): LogViewerTriagePayload | undefined {
    if (!rawTriage || typeof rawTriage !== 'object') {
      return undefined;
    }

    const summary = normalizeLogTriageSummary(rawTriage);
    const reasons = summary.reasons.map(reason => {
      const typed = reason as Pick<LogDiagnostic, 'code' | 'severity' | 'summary' | 'line' | 'eventType'>;
      return {
        code: typed.code,
        severity: typed.severity,
        summary: typed.summary,
        ...(typed.line !== undefined ? { line: typed.line } : {}),
        ...(typed.eventType !== undefined ? { eventType: typed.eventType } : {})
      };
    });

    return {
      hasErrors: summary.hasErrors,
      primaryReason: summary.primaryReason,
      reasons
    };
  }

  private update(stats: Stats | undefined): void {
    this.stats = stats;
    this.cacheBust = Date.now();
    if (this.ready) {
      this.postInit();
      this.requestTriageUpdate(true);
    }
  }

  private reveal(): void {
    this.panel.reveal(undefined, true);
  }

  private dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    LogViewerPanel.panels.delete(this.filePath);
  }
}
