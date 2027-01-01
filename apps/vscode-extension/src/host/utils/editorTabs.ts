import * as vscode from 'vscode';

/**
 * When a tab of an editor webview type that an earlier extension host left closes. VS Code keeps these tabs through
 * Developer: Restart Extension Host but hands them to no serializer of the new host, so they would stay blank.
 * - `activation`: when the extension activates.
 * - `customLogs`: when the Custom Logs feature starts, and whenever its setting is off.
 */
export type StaleTabCleanup = 'activation' | 'customLogs';

/** Every editor webview the extension opens. A tab of an older build matches by `viewType`, so never rename one. */
const EDITOR_WEBVIEWS = {
  logViewer: { viewType: 'electivus.apexLogViewer.logsView.logPanel', closedBy: 'activation' },
  executionMap: { viewType: 'electivus.apexLogViewer.executionMapPanel', closedBy: 'activation' },
  debugFlags: { viewType: 'electivus.apexLogViewer.logsView.debugFlagsPanel', closedBy: 'activation' },
  logsEditor: { viewType: 'electivus.apexLogViewer.logsView.editorPanel', closedBy: 'activation' },
  tailEditor: { viewType: 'electivus.apexLogViewer.tailView.editorPanel', closedBy: 'activation' },
  customLogsEditor: { viewType: 'electivus.apexLogViewer.customLogsView.editorPanel', closedBy: 'customLogs' },
  customLogViewer: { viewType: 'electivus.apexLogViewer.customLogs.viewerPanel', closedBy: 'customLogs' }
} as const satisfies Record<string, { viewType: string; closedBy: StaleTabCleanup }>;

export type EditorWebview = keyof typeof EDITOR_WEBVIEWS;

type CreateWebviewPanel = typeof vscode.window.createWebviewPanel;

/** The one way to open an editor webview, so every type it opens is one that `closedBy` cleans up. */
export function createEditorWebviewPanel(
  webview: EditorWebview,
  title: string,
  showOptions: Parameters<CreateWebviewPanel>[2],
  options: Parameters<CreateWebviewPanel>[3]
): vscode.WebviewPanel {
  return vscode.window.createWebviewPanel(EDITOR_WEBVIEWS[webview].viewType, title, showOptions, options);
}

/** VS Code may prefix webview tab types even though the API describes the panel's view type. */
const REPORTED_WEBVIEW_TAB_PREFIX = /^mainThreadWebview-/;

const viewTypesClosedBy = (cleanup: StaleTabCleanup): ReadonlySet<string> =>
  new Set(
    Object.values(EDITOR_WEBVIEWS)
      .filter(({ closedBy }) => closedBy === cleanup)
      .map(({ viewType }) => viewType)
  );

const viewTypesByCleanup: Record<StaleTabCleanup, ReadonlySet<string>> = {
  activation: viewTypesClosedBy('activation'),
  customLogs: viewTypesClosedBy('customLogs')
};

export function isEditorWebviewTab({ input }: vscode.Tab, cleanup: StaleTabCleanup): boolean {
  return (
    input instanceof vscode.TabInputWebview &&
    viewTypesByCleanup[cleanup].has(input.viewType.replace(REPORTED_WEBVIEW_TAB_PREFIX, ''))
  );
}

/** Scans the tab groups because a tab can outlive the extension host whose panel tracked it. */
export function closeTabs(matches: (tab: vscode.Tab) => boolean): void {
  const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(matches);
  if (tabs.length > 0) {
    void vscode.window.tabGroups.close(tabs);
  }
}
