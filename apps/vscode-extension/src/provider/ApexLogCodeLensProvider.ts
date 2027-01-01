import * as vscode from 'vscode';
import { isApexLogDocument } from '../host/utils/workspace';
import { localize } from '../host/utils/localize';

export class ApexLogCodeLensProvider implements vscode.CodeLensProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();

  readonly onDidChangeCodeLenses = this.onDidChangeEmitter.event;

  provideCodeLenses(document: vscode.TextDocument, token: vscode.CancellationToken): vscode.CodeLens[] {
    if (token.isCancellationRequested || !isApexLogDocument(document)) {
      return [];
    }
    const commands: vscode.Command[] = [
      {
        title: localize('openLogInViewer.codeLensTitle', 'Open in Apex Log Viewer'),
        command: 'electivus.apexLogViewer.log.openViewer',
        arguments: [document.uri]
      },
      {
        title: localize('executionMap.title', 'Execution Map'),
        command: 'electivus.apexLogViewer.log.openMap',
        arguments: [document.uri]
      }
    ];
    return commands.map(command => new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), command));
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
