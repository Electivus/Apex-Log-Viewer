import { CustomLogsViewProvider } from '../provider/CustomLogsViewProvider';
import { localize } from '../host/utils/localize';
import { createSessionEditorPanel } from './sessionEditorPanel';

export const CustomLogsEditorPanel = createSessionEditorPanel({
  webview: 'customLogsEditor',
  title: () => localize('customLogs.view.name', 'Custom Logs'),
  createController: context => new CustomLogsViewProvider(context)
});
