import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import proxyquire from 'proxyquire';

import type { ApexLogLifecycleEvent, DownloadRelatedLogsRequest, DownloadRelatedLogsResult } from '@alv/core';

import type { ExecutionMapToWebviewMessage } from '../../shared/executionMapMessages';
import { formatLocalized } from '../customLogsTestSupport';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

const OPENED_ID = '07L000000000001AAA';
const NEARBY_ID = '07L000000000002AAA';
const FAR_ID = '07L000000000003AAA';
const VIEW_TYPE = 'electivus.apexLogViewer.executionMapPanel';

type FakeUri = { fsPath: string; query: string; with(change: { query: string }): FakeUri; toString(): string };

function fileUri(fsPath: string, query = ''): FakeUri {
  return {
    fsPath,
    query,
    with: change => fileUri(fsPath, change.query),
    toString: () => `webview:${fsPath}${query && `?${query}`}`
  };
}

class FakePanel {
  readonly posted: ExecutionMapToWebviewMessage[] = [];
  revealed = 0;
  private receive: (message: unknown) => Promise<void> = async () => undefined;
  private closed: () => void = () => undefined;
  private wake: () => void = () => undefined;

  constructor(
    readonly viewType: string,
    readonly title: string,
    readonly options: { localResourceRoots: FakeUri[] }
  ) {}

  readonly webview = {
    html: '',
    asWebviewUri: (uri: FakeUri) => uri,
    postMessage: async (message: ExecutionMapToWebviewMessage) => {
      this.posted.push(message);
      this.wake();
      return true;
    },
    onDidReceiveMessage: (listener: (message: unknown) => Promise<void>) => void (this.receive = listener)
  };

  onDidDispose(listener: () => void): void {
    this.closed = listener;
  }

  reveal(): void {
    this.revealed += 1;
  }

  dispose(): void {
    this.closed();
  }

  send(message: unknown): Promise<void> {
    return this.receive(message);
  }

  async untilPosted(count: number): Promise<void> {
    while (this.posted.length < count) {
      await new Promise<void>(resolve => (this.wake = resolve));
    }
  }
}

type Download = (
  request: DownloadRelatedLogsRequest,
  signal: AbortSignal,
  observe: (event: ApexLogLifecycleEvent) => void
) => Promise<DownloadRelatedLogsResult>;

const noDownload: Download = async () => {
  throw new Error('nothing is downloaded without a click');
};

function load(core: Record<string, unknown> = {}, downloadRelatedLogs = noDownload) {
  const panels: FakePanel[] = [];
  const openedLogs: unknown[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const infos: string[] = [];
  const progress: Array<{ increment?: number; message?: string }> = [];
  let cancel: () => void = () => undefined;
  const vscode = {
    env: { language: 'pt-br' },
    ViewColumn: { Active: -1 },
    ProgressLocation: { Notification: 15 },
    Uri: { file: fileUri, joinPath: (base: FakeUri, ...parts: string[]) => fileUri(path.join(base.fsPath, ...parts)) },
    window: {
      activeTextEditor: undefined,
      createWebviewPanel: (viewType: string, title: string, _column: unknown, options: never) => {
        const panel = new FakePanel(viewType, title, options);
        panels.push(panel);
        return panel;
      },
      showErrorMessage: async (message: string) => void errors.push(message),
      showWarningMessage: async (message: string) => void warnings.push(message),
      showInformationMessage: async (message: string) => void infos.push(message),
      withProgress: (
        options: { cancellable: boolean },
        run: (report: { report(value: object): void }, token: object) => Promise<unknown>
      ) => {
        assert.equal(options.cancellable, true);
        return run(
          { report: value => void progress.push(value) },
          { onCancellationRequested: (listener: () => void) => void (cancel = listener) }
        );
      }
    }
  };
  const { ExecutionMapPanel } = proxyquireStrict('../../panel/ExecutionMapPanel', {
    vscode,
    ...(Object.keys(core).length > 0 ? { '@alv/core': { ...require('@alv/core'), ...core } } : {}),
    '../host/utils/editorTabs': proxyquireStrict('../../host/utils/editorTabs', { vscode }),
    '../host/utils/webviewHtml': { buildWebviewHtml: (_webview: unknown, _uri: unknown, script: string) => script },
    '../host/utils/logger': { logInfo: () => undefined, logWarn: () => undefined },
    '../host/utils/responsiveness': { recordInboundMessage: () => undefined },
    '../host/utils/localize': {
      localize: (_key: string, message: string, ...args: string[]) => formatLocalized(message, ...args)
    },
    '../host/utils/configManager': { getDownloadConcurrency: () => 3 },
    '../runtime/runtimeClient': { runtimeClient: { downloadRelatedLogs } },
    '../shared/telemetry': { safeSendEvent: () => undefined }
  }) as typeof import('../../panel/ExecutionMapPanel');
  ExecutionMapPanel.initialize(
    { extensionUri: fileUri('/extension'), subscriptions: [] } as never,
    async log => void openedLogs.push(log)
  );
  return {
    ExecutionMapPanel,
    panels,
    openedLogs,
    errors,
    warnings,
    infos,
    progress,
    cancel: () => cancel()
  };
}

suite('ExecutionMapPanel', () => {
  let root: string;
  let dayFolder: string;
  let opened: { logId: string; filePath: string };

  const writeLog = async (logId: string, clock: string): Promise<string> => {
    const filePath = path.join(dayFolder, `${logId}.log`);
    await fs.writeFile(
      filePath,
      `64.0 APEX_CODE,FINE\n${clock} (1)|USER_INFO|[EXTERNAL]|005000000000001|u@example.com|(GMT-03:00) X|GMT-03:00\n`
    );
    return filePath;
  };

  setup(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-execution-map-'));
    dayFolder = path.join(root, 'apexlogs', 'orgs', 'dev@example.com', 'logs', '2026-03-10');
    await fs.mkdir(dayFolder, { recursive: true });
    opened = { logId: OPENED_ID, filePath: await writeLog(OPENED_ID, '09:00:00.0') };
    await writeLog(NEARBY_ID, '09:01:00.0');
    await writeLog(FAR_ID, '11:00:00.0');
  });

  teardown(() => fs.rm(root, { recursive: true, force: true }));

  test('announces the opened log and then the logs near it, with roots limited to their folders', async () => {
    const { ExecutionMapPanel, panels } = load();

    await ExecutionMapPanel.show(opened);
    const panel = panels[0]!;
    assert.deepEqual(panel.posted, [], 'nothing is posted before the webview is ready');
    await panel.send({ type: 'executionMapReady' });

    const { size, mtimeMs } = await fs.stat(opened.filePath);
    const nearbyPath = path.join(dayFolder, `${NEARBY_ID}.log`);
    assert.deepEqual(panel.posted, [
      {
        type: 'executionMapInit',
        locale: 'pt-br',
        opened: {
          logId: OPENED_ID,
          fileName: `${OPENED_ID}.log`,
          uri: `webview:${opened.filePath}?v=${mtimeMs}`,
          sizeBytes: size,
          startedAt: Date.parse('2026-03-10T12:00:00Z')
        }
      },
      {
        type: 'executionMapNearby',
        nearby: [
          {
            logId: NEARBY_ID,
            fileName: `${NEARBY_ID}.log`,
            uri: `webview:${nearbyPath}`,
            sizeBytes: (await fs.stat(nearbyPath)).size,
            startedAt: Date.parse('2026-03-10T12:01:00Z')
          }
        ],
        omitted: 0,
        canDownload: true
      }
    ]);
    assert.equal(panel.viewType, VIEW_TYPE);
    assert.equal(panel.title, `Execution Map: ${OPENED_ID}.log`);
    assert.equal(panel.webview.html, 'executionMap.js');
    assert.deepEqual(
      panel.options.localResourceRoots.map(uri => uri.fsPath),
      [path.join('/extension', 'media'), dayFolder]
    );
  });

  test('a log outside the store opens alone, and its org is never asked', async () => {
    const { ExecutionMapPanel, panels, errors } = load();
    const filePath = path.join(root, 'saved.log');
    await fs.copyFile(opened.filePath, filePath);

    await ExecutionMapPanel.show({ logId: 'saved', filePath });
    await panels[0]!.send({ type: 'executionMapReady' });

    const [init, nearby] = panels[0]!.posted;
    assert.equal(init?.type === 'executionMapInit' && init.opened.startedAt, null);
    const alone = { type: 'executionMapNearby', nearby: [], omitted: 0, canDownload: false };
    assert.deepEqual(nearby, alone);
    assert.deepEqual(
      panels[0]!.options.localResourceRoots.map(uri => uri.fsPath),
      [path.join('/extension', 'media'), root]
    );

    await panels[0]!.send({ type: 'executionMapDownloadNearby' });
    assert.deepEqual(panels[0]!.posted.slice(2), [alone], 'the button is answered');
    assert.deepEqual(errors, []);
  });

  test('shows the opened log while the search still runs, and posts nothing after it is closed', async () => {
    let finish: (related: unknown) => void = () => undefined;
    const { ExecutionMapPanel, panels } = load({
      findRelatedLogs: () => new Promise(resolve => (finish = resolve))
    });
    await ExecutionMapPanel.show(opened);
    const panel = panels[0]!;

    const answered = panel.send({ type: 'executionMapReady' });
    await panel.untilPosted(1);
    assert.deepEqual(
      panel.posted.map(message => message.type),
      ['executionMapInit']
    );

    panel.dispose();
    finish({ logs: [], omitted: 0 });
    await answered;
    assert.equal(panel.posted.length, 1);
  });

  test('a failed search is told to the user and ends the wait of the webview', async () => {
    const { ExecutionMapPanel, panels, warnings } = load({
      findRelatedLogs: async () => {
        throw new Error('disk gone');
      }
    });
    await ExecutionMapPanel.show(opened);

    await panels[0]!.send({ type: 'executionMapReady' });

    assert.deepEqual(warnings, ['Failed to look for the logs near this one: disk gone']);
    assert.deepEqual(panels[0]!.posted.at(-1), {
      type: 'executionMapNearby',
      nearby: [],
      omitted: 0,
      canDownload: true
    });
  });

  test('opens in the Log Viewer only a log it has announced', async () => {
    const { ExecutionMapPanel, panels, openedLogs } = load();
    await ExecutionMapPanel.show(opened);
    const panel = panels[0]!;

    await panel.send({ type: 'executionMapOpenLog', logId: NEARBY_ID });
    assert.deepEqual(openedLogs, [], 'not announced yet');

    await panel.send({ type: 'executionMapReady' });
    for (const logId of [FAR_ID, '../secret', NEARBY_ID, OPENED_ID]) {
      await panel.send({ type: 'executionMapOpenLog', logId });
    }

    assert.deepEqual(
      openedLogs.map(log => (log as { filePath: string }).filePath),
      [path.join(dayFolder, `${NEARBY_ID}.log`), opened.filePath]
    );
  });

  test('keeps one panel per file, looks again when it is shown again, and opens a new one after it is closed', async () => {
    const { ExecutionMapPanel, panels } = load();
    await Promise.all([ExecutionMapPanel.show(opened), ExecutionMapPanel.show(opened)]);
    assert.equal(panels.length, 1);
    const panel = panels[0]!;
    assert.equal(panel.revealed, 1);
    await panel.send({ type: 'executionMapReady' });

    await writeLog(FAR_ID, '09:02:00.0');
    await ExecutionMapPanel.show(opened);
    await panel.untilPosted(4);

    assert.equal(panels.length, 1);
    assert.deepEqual(panel.posted[2], panel.posted[0], 'an unchanged log keeps its address');
    const again = panel.posted[3];
    assert.deepEqual(again?.type === 'executionMapNearby' && again.nearby.map(log => log.logId), [NEARBY_ID, FAR_ID]);

    await ExecutionMapPanel.show({ logId: NEARBY_ID, filePath: path.join(dayFolder, `${NEARBY_ID}.log`) });
    assert.equal(panels.length, 2);

    panel.dispose();
    await ExecutionMapPanel.show(opened);
    assert.equal(panels.length, 3);
  });

  test('tells the user when the log cannot be read, and opens no panel', async () => {
    const { ExecutionMapPanel, panels, errors } = load();

    await ExecutionMapPanel.show({ logId: 'gone', filePath: path.join(root, 'gone.log') });

    assert.equal(panels.length, 0);
    assert.match(errors[0] ?? '', /^Failed to read Apex log: ENOENT/);
  });

  suite('download of the nearby logs', () => {
    const DOWNLOADED_ID = '07L000000000004AAA';
    const click = { type: 'executionMapDownloadNearby' };

    async function openPanel(download: Download, core: Record<string, unknown> = {}) {
      const host = load(core, download);
      await host.ExecutionMapPanel.show(opened);
      const panel = host.panels[0]!;
      await panel.send({ type: 'executionMapReady' });
      const answers = () =>
        panel.posted
          .slice(2)
          .filter(message => message.type === 'executionMapNearby')
          .map(message => ({
            ids: message.nearby.map(log => log.logId),
            omitted: message.omitted,
            canDownload: message.canDownload
          }));
      return { ...host, panel, answers };
    }

    test('asks for the time of the opened log, and announces what came', async () => {
      const requests: DownloadRelatedLogsRequest[] = [];
      const { panel, answers, openedLogs, progress, infos, errors, warnings } = await openPanel(
        async (request, _signal, observe) => {
          requests.push(request);
          observe({ operation: 'download-related', phase: 'materializing', completed: 0, total: 2 });
          observe({ operation: 'require-local-path', phase: 'materializing' });
          await writeLog(DOWNLOADED_ID, '09:00:30.0');
          observe({ operation: 'download-related', phase: 'materializing', completed: 1, total: 2 });
          observe({ operation: 'download-related', phase: 'materializing', completed: 2, total: 2 });
          return { downloaded: 1, omitted: 4, failures: [] };
        }
      );

      await panel.send(click);

      assert.deepEqual(
        requests.map(request => [request.opened.filePath, request.opened.startedAt, request.concurrency]),
        [[opened.filePath, Date.parse('2026-03-10T12:00:00Z'), 3]]
      );
      assert.deepEqual(answers(), [{ ids: [DOWNLOADED_ID, NEARBY_ID], omitted: 4, canDownload: true }]);
      assert.deepEqual(progress, [
        { increment: 0, message: '0 of 2 logs' },
        { increment: 50, message: '1 of 2 logs' },
        { increment: 50, message: '2 of 2 logs' }
      ]);
      assert.deepEqual([infos, warnings, errors], [['Logs downloaded near this one: 1.'], [], []]);

      await panel.send({ type: 'executionMapOpenLog', logId: DOWNLOADED_ID });
      assert.equal(openedLogs.length, 1);
    });

    test('two clicks start one download, and a later click starts another', async () => {
      const finish: Array<() => void> = [];
      const { panel, answers } = await openPanel(
        () => new Promise(resolve => finish.push(() => resolve({ downloaded: 1, omitted: 0, failures: [] })))
      );

      const first = panel.send(click);
      await panel.send(click);
      assert.equal(finish.length, 1);
      assert.deepEqual(answers(), []);
      finish[0]!();
      await first;
      assert.equal(answers().length, 1);

      const later = panel.send(click);
      finish[1]!();
      await later;
      assert.equal(answers().length, 2);
    });

    test('a cancel is answered without an error, with what was saved', async () => {
      const { panel, answers, cancel, errors } = await openPanel(async (_request, signal) => {
        await writeLog(DOWNLOADED_ID, '09:00:30.0');
        cancel();
        assert.equal(signal.aborted, true);
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      });

      await panel.send(click);

      assert.deepEqual(answers(), [{ ids: [DOWNLOADED_ID, NEARBY_ID], omitted: 0, canDownload: true }]);
      assert.deepEqual(errors, []);
    });

    test('a failure is answered, and says why and what to do', async () => {
      const { panel, answers, errors } = await openPanel(async () => {
        throw new Error('The org could not be resolved.', { cause: new Error('No login for dev@example.com') });
      });

      await panel.send(click);

      assert.deepEqual(answers(), [{ ids: [NEARBY_ID], omitted: 0, canDownload: true }]);
      assert.deepEqual(errors, [
        'Failed to download the logs near this one: No login for dev@example.com. Check that the org is connected in the Salesforce CLI, and try again.'
      ]);
    });

    test('says how many logs failed', async () => {
      const { ApexLogLifecycleError } = require('@alv/core') as typeof import('@alv/core');
      const error = new ApexLogLifecycleError('remote-acquisition', 'Timed out.', { operation: 'download-related' });
      const { panel, answers, warnings } = await openPanel(async () => ({
        downloaded: 1,
        omitted: 0,
        failures: [{ logId: FAR_ID, error }]
      }));

      await panel.send(click);

      assert.equal(answers().length, 1);
      assert.deepEqual(warnings, [
        'Could not download 1 of the logs near this one: Timed out. Download again to get the missing ones.'
      ]);
    });

    test('answers a click that downloads nothing, also when logs were left out', async () => {
      const { panel, answers, infos } = await openPanel(async () => ({ downloaded: 0, omitted: 3, failures: [] }));

      await panel.send(click);

      assert.equal(answers().length, 1);
      assert.deepEqual(infos, ['No more logs to download near this one, within the limits of the map.']);
    });

    test('only the end of a download posts the nearby logs, also when the map is shown again meanwhile', async () => {
      const searches: Array<() => void> = [];
      let finish: () => void = () => undefined;
      const { ExecutionMapPanel, panels } = load(
        { findRelatedLogs: () => new Promise(resolve => searches.push(() => resolve({ logs: [], omitted: 0 }))) },
        () => new Promise(resolve => (finish = () => resolve({ downloaded: 1, omitted: 4, failures: [] })))
      );
      await ExecutionMapPanel.show(opened);
      const panel = panels[0]!;
      const posts = () => panel.posted.map(message => message.type);
      const ready = panel.send({ type: 'executionMapReady' });
      const clicked = panel.send(click);

      await ExecutionMapPanel.show(opened);
      for (const search of searches) search();
      await ready;
      assert.deepEqual(posts(), ['executionMapInit', 'executionMapInit']);

      const searched = searches.length;
      finish();
      while (searches.length === searched) await new Promise(resolve => setImmediate(resolve));
      await ExecutionMapPanel.show(opened);
      for (const search of searches) search();
      await clicked;

      assert.deepEqual(posts(), ['executionMapInit', 'executionMapInit', 'executionMapInit', 'executionMapNearby']);
      const last = panel.posted.at(-1);
      assert.equal(last?.type === 'executionMapNearby' && last.omitted, 4);
    });

    test('keeps the count of logs left out until the next download that ends', async () => {
      const results: Array<DownloadRelatedLogsResult | Error> = [
        { downloaded: 2, omitted: 4, failures: [] },
        new Error('offline'),
        { downloaded: 0, omitted: 1, failures: [] }
      ];
      let omittedOnDisk = 1;
      const { ExecutionMapPanel, panel, answers } = await openPanel(
        async () => {
          const result = results.shift()!;
          if (result instanceof Error) throw result;
          return result;
        },
        { findRelatedLogs: async () => ({ logs: [], omitted: omittedOnDisk }) }
      );
      const lastCount = () => answers().at(-1)?.omitted;
      const showAgain = async () => {
        const posted = panel.posted.length;
        await ExecutionMapPanel.show(opened);
        await panel.untilPosted(posted + 2);
      };

      await panel.send(click);
      assert.equal(lastCount(), 5);
      await showAgain();
      assert.equal(lastCount(), 5);
      omittedOnDisk = 3;
      await showAgain();
      assert.equal(lastCount(), 5, 'two of the logs reached the disk');
      await panel.send(click);
      assert.equal(lastCount(), 5, 'a failed download says nothing new');
      await panel.send(click);
      assert.equal(lastCount(), 4);
    });

    test('closing the panel stops the download', async () => {
      const { panel, answers, errors } = await openPanel(
        (_request, signal) =>
          new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
      );

      const clicked = panel.send(click);
      panel.dispose();
      await clicked;

      assert.deepEqual(answers(), []);
      assert.deepEqual(errors, []);
    });
  });
});
