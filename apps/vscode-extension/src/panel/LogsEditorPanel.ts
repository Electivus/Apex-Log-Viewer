import { SfLogsViewProvider } from '../provider/SfLogsViewProvider';
import { localize } from '../host/utils/localize';
import { createSessionEditorPanel } from './sessionEditorPanel';

export const LogsEditorPanel = createSessionEditorPanel({
  webview: 'logsEditor',
  title: () => localize('salesforce.logs.view.name', 'Apex Logs'),
  createController: context => new SfLogsViewProvider(context)
});
