import { SfLogTailViewProvider } from '../provider/SfLogTailViewProvider';
import { localize } from '../host/utils/localize';
import { createSessionEditorPanel } from './sessionEditorPanel';

export const TailEditorPanel = createSessionEditorPanel({
  webview: 'tailEditor',
  title: () => localize('salesforce.tail.view.name', 'Apex Tail'),
  createController: context => new SfLogTailViewProvider(context)
});
