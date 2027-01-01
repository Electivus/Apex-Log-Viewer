import assert from 'node:assert/strict';
import proxyquire from 'proxyquire';
import * as payloadColumnsModule from '../../provider/customLogsPayloadColumns';
import { WEBVIEW_SESSION_MOUNT_DELAY_MS } from '../../provider/webviewSession';

import {
  APP_LOG,
  FakeHost,
  LINKED,
  NEBULA,
  createFakeRuntimeClient,
  createMemento,
  entry,
  formatLocalized,
  row,
  vscodeStub as sharedVscodeStub,
  type RecordedEvent
} from '../customLogsTestSupport';
import { FakeClock, createWebviewSessionForTest, settle } from '../webviewSessionTestSupport';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

const LOG_ID = 'a02000000000001AAA';
const ENTRY_A = 'a01000000000001AAA';
const ENTRY_B = 'a01000000000002AAA';
const STATE_KEY = 'electivus.apexLogViewer.customLogs.payloadColumns';

type EntryResult = {
  entry: { sequence: number; message: string; messageTruncated?: boolean };
  details: Array<Record<string, unknown>>;
  rawPayload: Record<string, unknown>;
};

function entryResult(overrides: Partial<EntryResult> = {}): EntryResult {
  return {
    entry: { sequence: 31, message: 'Divide by 0' },
    details: [
      {
        key: 'ExceptionStackTrace__c',
        label: 'Exception Stack Trace',
        state: 'value',
        value: 'AnonymousBlock: line 7',
        format: 'text'
      },
      {
        key: 'RecordJson__c',
        label: 'Record JSON',
        state: 'value',
        value: '{"Name":"Probe","Big":12345678901234567890}',
        format: 'json',
        truncated: false
      },
      { key: 'HttpRequestBody__c', label: 'Http Request Body', state: 'hidden' },
      { key: 'Tags__c', label: 'Tags', state: 'empty' },
      { key: 'Unused__c', label: 'Unused', state: 'unmapped' }
    ],
    rawPayload: { state: 'unmapped' },
    ...overrides
  };
}

function load() {
  const fake = createFakeRuntimeClient();
  const memento = createMemento();
  const events: RecordedEvent[] = [];
  const documents: Array<{ name: string; text: string; format: string }> = [];
  const apexLogOpens: Array<[{ logId: string; startTime: string | undefined }, string | undefined]> = [];
  const clipboard: string[] = [];
  const panels: Array<{ host: FakeHost & { title: string; revealed: number; viewType: string } }> = [];

  const vscodeStub = {
    env: { language: 'en', clipboard: { writeText: async (text: string) => void clipboard.push(text) } },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
    window: {
      activeTextEditor: undefined,
      createWebviewPanel: (viewType: string) => {
        const host = Object.assign(new FakeHost(), { title: '', revealed: 0, viewType });
        const panel = {
          title: '',
          webview: host.webview,
          reveal: () => void (host.revealed += 1),
          dispose: () => host.dispose(),
          onDidDispose: (listener: () => void) => host.onDidDispose(listener)
        };
        Object.defineProperty(panel, 'title', {
          get: () => host.title,
          set: (value: string) => void (host.title = value)
        });
        panels.push({ host });
        return panel;
      }
    }
  };

  const stubs = {
    vscode: vscodeStub,
    '../provider/customLogsPayloadColumns': payloadColumnsModule,
    '../host/utils/localize': {
      localize: (_key: string, message: string, ...args: Array<string | number>) => formatLocalized(message, ...args)
    },
    '../host/utils/logger': { logInfo: () => undefined, logWarn: () => undefined },
    '../host/utils/responsiveness': { recordInboundMessage: () => undefined },
    '../host/utils/webviewHtml': { buildWebviewHtml: () => '<html></html>' },
    '../host/utils/editorTabs': proxyquireStrict('../../host/utils/editorTabs', { vscode: vscodeStub }),
    '../host/utils/workspace': { findCustomLogsProjectDir: async () => '/project' },
    '../host/utils/customLogDocuments': {
      openCustomLogDocument: async (document: { name: string; text: string; format: string }) =>
        void documents.push(document)
    },
    '../host/services/logService': {
      LogService: class {
        async openLog(log: { logId: string; startTime: string | undefined }, org?: string) {
          apexLogOpens.push([log, org]);
        }
      }
    },
    '../runtime/runtimeClient': { runtimeClient: fake.client },
    '../shared/telemetry': {
      safeSendEvent: (name: string, properties?: Record<string, string>, measurements?: Record<string, number>) => {
        events.push({ name, properties, measurements });
      }
    }
  };
  const { CustomLogViewerPanel } = proxyquireStrict(
    '../../panel/CustomLogViewerPanel',
    stubs
  ) as typeof import('../../panel/CustomLogViewerPanel');

  CustomLogViewerPanel.initialize({ extensionUri: {}, subscriptions: [], workspaceState: memento } as never);

  fake.handlers.customLogGet = async params => ({
    source: { id: 'nebula', label: 'Nebula Logger', shape: 'transactions' },
    log: row(LOG_ID, 'Log-000739', { counts: { entries: 2, errors: 1 } }),
    logPayload: { state: 'value', value: '{"header":true}', format: 'json' },
    entryColumns: [{ key: 'OriginType__c', label: 'Origin Type' }],
    entries: params.cursor ? [entry(ENTRY_B, 2)] : [entry(ENTRY_A, 1)],
    payloadFields: [],
    nextCursor: params.cursor ? null : 'cursor-1',
    apexLog: LINKED
  });
  fake.handlers.customLogSources = async () => ({
    sources: [{ ...NEBULA, payload: { entry: { field: 'Payload__c', columns: ['orderId'] } } }, APP_LOG],
    issues: []
  });
  fake.handlers.customLogEntry = async () => entryResult();

  async function open(
    options: {
      targetOrg?: string;
      sourceId?: string;
      logId?: string;
      payloadDefaults?: string[];
      focusEntryId?: string;
    } = {}
  ) {
    await CustomLogViewerPanel.show({
      targetOrg: 'dev@example.com',
      sourceId: 'nebula',
      logId: LOG_ID,
      payloadDefaults: ['orderId'],
      ...options
    });
    const { host } = panels.at(-1)!;
    await host.emit({ type: 'customLogViewerReady' });
    return host;
  }

  async function openList() {
    const clock = new FakeClock();
    const { CustomLogsViewProvider } = proxyquireStrict('../../provider/CustomLogsViewProvider', {
      ...stubs,
      vscode: { ...vscodeStub, Disposable: sharedVscodeStub.Disposable },
      './customLogsPayloadColumns': payloadColumnsModule,
      '../panel/CustomLogViewerPanel': { CustomLogViewerPanel },
      '../host/utils/orgManager': {
        OrgManager: class {
          async ensureProjectDefaultSelected() {}
          getSelectedOrg() {
            return undefined;
          }
        }
      },
      '../host/utils/workspace': {
        findCustomLogsProjectDir: async () => '/project',
        onSfdxProjectFileChanged: () => ({ dispose: () => undefined })
      },
      './webviewHost': { createWebviewViewHost: (view: unknown) => view },
      './webviewSession': {
        createWebviewSession: (options: never) => createWebviewSessionForTest(options, clock)
      }
    }) as typeof import('../../provider/CustomLogsViewProvider');
    const provider = new CustomLogsViewProvider({ extensionUri: {}, workspaceState: memento } as never);
    const host = new FakeHost();
    provider.resolveWebviewView(host as never);
    await clock.advanceBy(WEBVIEW_SESSION_MOUNT_DELAY_MS);
    await host.emit({ type: 'customLogsReady', mountSequence: 1 });
    return { host, provider };
  }

  return { CustomLogViewerPanel, fake, memento, events, documents, apexLogOpens, clipboard, panels, open, openList };
}

const textOf = (host: FakeHost) => JSON.stringify(host.posted);

const entryIdAt = (index: number) => `a01${String(index).padStart(12, '0')}AAA`;

/** A Nebula log of `total` entries that `get` pages by its cursor and limit, as core does. */
function pagedLog(total: number) {
  return async (params: { cursor?: string; limit?: number }) => {
    const start = params.cursor ? Number(params.cursor) : 0;
    const end = Math.min(total, start + (params.limit ?? 200));
    return {
      source: { id: 'nebula', label: 'Nebula Logger', shape: 'transactions' as const },
      log: row(LOG_ID, 'Log-000739'),
      entryColumns: [],
      entries: Array.from({ length: end - start }, (_, offset) => entry(entryIdAt(start + offset), start + offset + 1)),
      payloadFields: [],
      nextCursor: end < total ? String(end) : null,
      apexLog: LINKED
    };
  };
}

const focusAnswers = (host: FakeHost) =>
  host.posted
    .filter(message => message.type === 'customLogViewerFocus')
    .map(message => [message.entryId, message.state] as const);
const pageReads = (calls: Array<{ cursor?: string; limit?: number }>) => calls.map(call => [call.cursor, call.limit]);

suite('Custom Logs viewer panel', () => {
  test('loads the log, its first entries and the source defaults, and never sends long text to the webview', async () => {
    const { fake, open } = load();

    const host = await open();

    assert.deepEqual(fake.calls.customLogGet, [
      { targetOrg: 'dev@example.com', projectDir: '/project', source: 'nebula', logId: LOG_ID, limit: 200 }
    ]);
    assert.deepEqual(fake.calls.customLogSources, [], 'the defaults come from the list that opened the log');
    assert.deepEqual(
      host.posted.map(message => message.type),
      [
        'customLogViewerLoading',
        'customLogViewerLoading',
        'customLogViewerInit',
        'customLogViewerEntries',
        'customLogViewerLoading',
        'customLogViewerLoading'
      ]
    );
    const init = host.last('customLogViewerInit') as never as Record<string, unknown>;
    assert.deepEqual(init.logPayload, { key: 'payload', label: 'Payload', state: 'value', format: 'json' });
    assert.deepEqual(init.payloadColumns, { defaults: ['orderId'], added: [] });
    assert.deepEqual(init.apexLog, LINKED);
    assert.equal(textOf(host).includes('"header":true'), false, 'the header payload text stays in the host');
    const entries = host.last('customLogViewerEntries') as never as { mode: string; hasMore: boolean };
    assert.equal(entries.mode, 'replace');
    assert.equal(entries.hasMore, true);
    assert.equal(host.title, 'Custom log: Log-000739');
  });

  test('refresh reads the log again and keeps the defaults it was opened with', async () => {
    const { fake, open } = load();
    const host = await open({ payloadDefaults: ['http.status'] });

    await host.emit({ type: 'customLogViewerRefresh' });

    assert.equal(fake.calls.customLogGet.length, 2);
    assert.deepEqual(fake.calls.customLogSources, []);
    assert.deepEqual((host.last('customLogViewerInit') as never as Record<string, unknown>).payloadColumns, {
      defaults: ['http.status'],
      added: []
    });
  });

  test('a second request for the same log reveals the open panel', async () => {
    const { panels, open, CustomLogViewerPanel } = load();
    const host = await open();

    await CustomLogViewerPanel.show({
      targetOrg: 'dev@example.com',
      sourceId: 'nebula',
      logId: LOG_ID,
      payloadDefaults: []
    });

    assert.equal(panels.length, 1);
    assert.equal(host.revealed, 1);
  });

  test('closing all viewers disposes every open panel and lets a log open again afterwards', async () => {
    const { panels, open, fake, CustomLogViewerPanel } = load();
    const first = await open();
    const second = await open({ logId: 'a02000000000002AAA' });
    fake.calls.customLogGet.length = 0;

    CustomLogViewerPanel.closeAll();
    await first.emit({ type: 'customLogViewerRefresh' });
    await second.emit({ type: 'customLogViewerRefresh' });

    assert.deepEqual(fake.calls.customLogGet, [], 'a closed viewer no longer reads from core');
    await open();
    assert.equal(panels.length, 3, 'the closed log opens in a new panel instead of revealing a dead one');
  });

  test('a failed load says so in the log scope and stops the spinners', async () => {
    const { fake, events, open } = load();
    fake.handlers.customLogGet = async () => {
      throw new Error('Log not found');
    };

    const host = await open();

    assert.deepEqual(host.last('customLogViewerError'), {
      type: 'customLogViewerError',
      scope: 'log',
      message: 'Log not found'
    });
    assert.deepEqual(
      host.posted.slice(-2).map(message => [message.scope, message.value]),
      [
        ['log', false],
        ['entries', false]
      ]
    );
    assert.equal(events.find(event => event.name === 'customLogs.openLog')?.properties?.outcome, 'error');
  });

  suite('entries', () => {
    test('load more continues from the cursor the panel holds and appends', async () => {
      const { fake, open } = load();
      const host = await open();

      await host.emit({ type: 'customLogViewerLoadMoreEntries' });
      await host.emit({ type: 'customLogViewerLoadMoreEntries' });

      assert.equal(fake.calls.customLogGet.length, 2, 'the last page leaves nothing to load');
      assert.equal(fake.calls.customLogGet[1]?.cursor, 'cursor-1');
      const appended = host.last('customLogViewerEntries') as never as { mode: string; hasMore: boolean };
      assert.equal(appended.mode, 'append');
      assert.equal(appended.hasMore, false);
    });

    test('refresh reads the log again from the first page', async () => {
      const { fake, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerLoadMoreEntries' });

      await host.emit({ type: 'customLogViewerRefresh' });

      assert.equal(fake.calls.customLogGet.at(-1)?.cursor, undefined);
      assert.equal((host.last('customLogViewerEntries') as never as { mode: string }).mode, 'replace');
    });
  });

  suite('landing on the entry the list opened', () => {
    test('answers found after the first page that holds it, with one read', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(3);

      const host = await open({ focusEntryId: entryIdAt(1) });

      assert.deepEqual(pageReads(fake.calls.customLogGet), [[undefined, 200]]);
      assert.deepEqual(focusAnswers(host), [[entryIdAt(1), 'found']]);
      const types = host.posted.map(message => message.type);
      assert.ok(types.indexOf('customLogViewerEntries') < types.indexOf('customLogViewerFocus'));
    });

    test('chases pages of 2,000 from the cursor until the entry arrives', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(4_500);

      const host = await open({ focusEntryId: entryIdAt(4_300) });

      assert.deepEqual(pageReads(fake.calls.customLogGet), [
        [undefined, 200],
        ['200', 2_000],
        ['2200', 2_000],
        ['4200', 2_000]
      ]);
      assert.deepEqual(focusAnswers(host), [[entryIdAt(4_300), 'found']]);
      const appended = host.posted.filter(
        message => message.type === 'customLogViewerEntries' && message.mode === 'append'
      );
      assert.equal(appended.length, 3);
    });

    test('stops after a page reaches 10,000 entries with notLoaded, and the next Load more lands on it', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(10_500);

      const host = await open({ focusEntryId: entryIdAt(10_300) });

      assert.equal(fake.calls.customLogGet.length, 6, 'the first page and five chased pages reach 10,200 entries');
      assert.deepEqual(focusAnswers(host), [[entryIdAt(10_300), 'notLoaded']]);

      await host.emit({ type: 'customLogViewerLoadMoreEntries' });

      assert.deepEqual(pageReads(fake.calls.customLogGet).at(-1), ['10200', 200]);
      assert.deepEqual(focusAnswers(host).at(-1), [entryIdAt(10_300), 'found']);
    });

    test('answers notFound when every entry is delivered without it', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(300);

      const host = await open({ focusEntryId: 'a01000000009999AAA' });

      assert.deepEqual(pageReads(fake.calls.customLogGet), [
        [undefined, 200],
        ['200', 2_000]
      ]);
      assert.deepEqual(focusAnswers(host), [['a01000000009999AAA', 'notFound']]);
    });

    test('a second entry of an open log reveals its viewer and lands there, without a new panel', async () => {
      const { fake, panels, open, CustomLogViewerPanel } = load();
      fake.handlers.customLogGet = pagedLog(3);
      const host = await open({ focusEntryId: entryIdAt(0) });

      await CustomLogViewerPanel.show({
        targetOrg: 'dev@example.com',
        sourceId: 'nebula',
        logId: LOG_ID,
        payloadDefaults: [],
        focusEntryId: entryIdAt(2)
      });
      await settle();

      assert.equal(panels.length, 1);
      assert.equal(host.revealed, 1);
      assert.equal(fake.calls.customLogGet.length, 1, 'the entry was already delivered');
      assert.deepEqual(focusAnswers(host), [
        [entryIdAt(0), 'found'],
        [entryIdAt(2), 'found']
      ]);
    });

    test('a request made during a chase is the one answered', async () => {
      const { fake, open, CustomLogViewerPanel } = load();
      const paged = pagedLog(4_500);
      fake.handlers.customLogGet = async params => {
        if (params.cursor === '200') {
          void CustomLogViewerPanel.show({
            targetOrg: 'dev@example.com',
            sourceId: 'nebula',
            logId: LOG_ID,
            payloadDefaults: [],
            focusEntryId: entryIdAt(100)
          });
        }
        return paged(params);
      };

      const host = await open({ focusEntryId: entryIdAt(4_300) });
      await settle();

      assert.deepEqual(focusAnswers(host), [[entryIdAt(100), 'found']]);
      assert.equal(fake.calls.customLogGet.length, 2, 'the chase stops once the newer request is answered');
    });

    test('refresh keeps a request it has not answered', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(10_500);
      const host = await open({ focusEntryId: entryIdAt(10_300) });

      await host.emit({ type: 'customLogViewerRefresh' });
      await host.emit({ type: 'customLogViewerLoadMoreEntries' });

      assert.deepEqual(focusAnswers(host), [
        [entryIdAt(10_300), 'notLoaded'],
        [entryIdAt(10_300), 'notLoaded'],
        [entryIdAt(10_300), 'found']
      ]);
    });

    test('opening the log without an entry answers nothing', async () => {
      const { fake, open } = load();
      fake.handlers.customLogGet = pagedLog(4_500);

      const host = await open();

      assert.equal(fake.calls.customLogGet.length, 1);
      assert.deepEqual(focusAnswers(host), []);
    });
  });

  suite('long fields', () => {
    test("lists an entry's fields by state, message first and payload last, without text and without unmapped ones", async () => {
      const { fake, events, open } = load();
      fake.handlers.customLogEntry = async () =>
        entryResult({
          entry: { sequence: 31, message: 'Divide by 0', messageTruncated: true },
          rawPayload: { state: 'value', value: '{"orderId":1}', format: 'json' }
        });
      const host = await open();
      host.clear();

      await host.emit({ type: 'customLogViewerOpenEntry', entryId: ENTRY_A });

      assert.deepEqual(fake.calls.customLogEntry, [
        { targetOrg: 'dev@example.com', projectDir: '/project', source: 'nebula', entryId: ENTRY_A }
      ]);
      assert.deepEqual(host.last('customLogViewerEntryFields'), {
        type: 'customLogViewerEntryFields',
        entryId: ENTRY_A,
        fields: [
          { key: 'message', label: 'Message', state: 'value', format: 'text', truncated: true },
          { key: 'ExceptionStackTrace__c', label: 'Exception Stack Trace', state: 'value', format: 'text' },
          { key: 'RecordJson__c', label: 'Record JSON', state: 'value', format: 'json', truncated: false },
          { key: 'HttpRequestBody__c', label: 'Http Request Body', state: 'hidden' },
          { key: 'Tags__c', label: 'Tags', state: 'empty' },
          { key: 'payload', label: 'Payload', state: 'value', format: 'json' }
        ]
      });
      const wire = textOf(host);
      for (const secret of ['AnonymousBlock', 'Probe', 'orderId', 'Divide by 0']) {
        assert.equal(wire.includes(secret), false, `${secret} must stay in the host`);
      }
      assert.equal(events.find(event => event.name === 'customLogs.openEntry')?.properties?.outcome, 'ok');
    });

    test('answers only for entries it delivered', async () => {
      const { fake, open } = load();
      const host = await open();
      host.clear();

      await host.emit({ type: 'customLogViewerOpenEntry', entryId: 'a01000000000999AAA' });
      await host.emit({
        type: 'customLogViewerOpenField',
        target: { kind: 'entry', entryId: 'a01000000000999AAA', key: 'message' }
      });

      assert.equal(fake.calls.customLogEntry.length, 0);
      assert.equal(host.posted.length, 0);
    });

    test('opens a held value as a document named after the field, the log and the entry', async () => {
      const { documents, events, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerOpenEntry', entryId: ENTRY_A });

      await host.emit({
        type: 'customLogViewerOpenField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'RecordJson__c' }
      });
      await host.emit({
        type: 'customLogViewerOpenField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'message' }
      });

      assert.deepEqual(documents, [
        { name: 'Record JSON - Log-000739 #31', text: '{"Name":"Probe","Big":12345678901234567890}', format: 'json' },
        { name: 'Message - Log-000739 #31', text: 'Divide by 0', format: 'text' }
      ]);
      assert.deepEqual(
        events.filter(event => event.name === 'customLogs.openField').map(event => event.properties),
        [
          { outcome: 'ok', kind: 'detail', format: 'json' },
          { outcome: 'ok', kind: 'message', format: 'text' }
        ]
      );
    });

    test('does not open a field the panel never offered or one that has no text', async () => {
      const { documents, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerOpenEntry', entryId: ENTRY_A });

      for (const key of ['HttpRequestBody__c', 'Tags__c', 'Unused__c', 'Nope__c', 'payload']) {
        await host.emit({ type: 'customLogViewerOpenField', target: { kind: 'entry', entryId: ENTRY_A, key } });
      }

      assert.deepEqual(documents, []);
    });

    test('fetches the entry on demand when a delivered entry was never opened', async () => {
      const { fake, documents, open } = load();
      const host = await open();

      await host.emit({
        type: 'customLogViewerOpenField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'ExceptionStackTrace__c' }
      });

      assert.equal(fake.calls.customLogEntry.length, 1);
      assert.equal(documents[0]?.text, 'AnonymousBlock: line 7');
    });

    test('a refresh drops the entries it held, so a field opens with the text read after the refresh', async () => {
      const { fake, documents, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerOpenEntry', entryId: ENTRY_A });
      fake.handlers.customLogEntry = async () => entryResult({ entry: { sequence: 31, message: 'Divide by 1' } });

      await host.emit({ type: 'customLogViewerRefresh' });
      await host.emit({
        type: 'customLogViewerOpenField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'message' }
      });

      assert.equal(fake.calls.customLogEntry.length, 2);
      assert.equal(documents.at(-1)?.text, 'Divide by 1');
    });

    test('opens the header payload the panel holds, and nothing when the source maps none', async () => {
      const { fake, documents, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerOpenField', target: { kind: 'logPayload' } });
      assert.deepEqual(documents, [{ name: 'Payload - Log-000739', text: '{"header":true}', format: 'json' }]);

      const previous = fake.handlers.customLogGet;
      fake.handlers.customLogGet = async params => ({ ...((await previous(params)) as object), logPayload: undefined });
      documents.length = 0;
      await host.emit({ type: 'customLogViewerRefresh' });
      await host.emit({ type: 'customLogViewerOpenField', target: { kind: 'logPayload' } });
      assert.deepEqual(documents, []);
      assert.equal('logPayload' in (host.last('customLogViewerInit') as object), false);
    });
  });

  suite('Apex log link', () => {
    test('opens the linked Apex log with the id the panel holds, never one from the webview', async () => {
      const { apexLogOpens, events, open } = load();
      const host = await open();

      await host.emit({ type: 'customLogViewerOpenApexLog', logId: '07L000000000999AAA' });

      assert.deepEqual(apexLogOpens, [[{ logId: LINKED.logId, startTime: LINKED.startTime }, 'dev@example.com']]);
      assert.equal(events.find(event => event.name === 'customLogs.openApexLog')?.properties?.outcome, 'linked');
    });

    test('opens nothing when there is no link, and records why', async () => {
      const { fake, apexLogOpens, events, open } = load();
      const previous = fake.handlers.customLogGet;
      fake.handlers.customLogGet = async params => ({
        ...((await previous(params)) as object),
        apexLog: { state: 'unavailable', reason: 'noAccess' }
      });
      const host = await open();

      await host.emit({ type: 'customLogViewerOpenApexLog' });

      assert.deepEqual(apexLogOpens, []);
      assert.equal(events.find(event => event.name === 'customLogs.openApexLog')?.properties?.outcome, 'unavailable');
    });
  });

  suite('JSON columns and clipboard', () => {
    test('acknowledges unchanged and over-limit requests to reconcile either originating webview', async () => {
      const { open, openList, memento } = load();
      const added = Array.from({ length: 50 }, (_, index) => `path${index}`);
      memento.values.set(STATE_KEY, { 'entry:nebula': added });
      const list = await openList();
      const viewer = await open();

      for (const [host, request, response] of [
        [list.host, 'customLogsShowPayloadColumn', 'customLogsPayloadColumns'],
        [viewer, 'customLogViewerShowPayloadColumn', 'customLogViewerPayloadColumns']
      ] as const) {
        for (const path of ['path0', 'overflow']) {
          list.host.clear();
          viewer.clear();
          await host.emit({ type: request, path, shown: true });
          assert.deepEqual(host.ofType(response), [{ type: response, value: { defaults: ['orderId'], added } }]);
          assert.deepEqual((host === viewer ? list.host : viewer).posted, []);
        }
      }
      list.provider.dispose();
    });

    test('disposing a list or viewer leaves the remaining viewers subscribed', async () => {
      const { open, openList, memento } = load();
      const list = await openList();
      const closed = await open();
      const remaining = await open({ logId: 'a02000000000002AAA' });
      let release!: () => void;
      const persisted = new Promise<void>(resolve => (release = resolve));
      memento.update = (key, value) => {
        memento.values.set(key, value);
        return persisted;
      };

      const changed = list.host.emit({ type: 'customLogsShowPayloadColumn', path: 'traceId', shown: true });
      await settle();
      list.provider.dispose();
      closed.dispose();
      list.host.clear();
      closed.clear();
      remaining.clear();
      release();
      await changed;

      assert.deepEqual(list.host.posted, []);
      assert.deepEqual(closed.posted, []);
      assert.deepEqual(remaining.last('customLogViewerPayloadColumns')?.value, {
        defaults: ['orderId'],
        added: ['traceId']
      });
      const reopened = await open();
      await remaining.emit({ type: 'customLogViewerShowPayloadColumn', path: 'traceId', shown: false });
      assert.deepEqual(reopened.last('customLogViewerPayloadColumns')?.value, { defaults: ['orderId'], added: [] });
    });

    test('initializes with current columns after changes before readiness and during the load', async () => {
      const { CustomLogViewerPanel, panels, fake, memento } = load();
      const store = payloadColumnsModule.createPayloadColumnsStore(memento);
      await CustomLogViewerPanel.show({ sourceId: 'nebula', logId: LOG_ID, payloadDefaults: ['orderId'] });
      const host = panels[0]!.host;
      await store.show('nebula', 'http.status', true);
      assert.deepEqual(host.posted, []);
      const get = fake.handlers.customLogGet;
      let release!: () => void;
      const held = new Promise<void>(resolve => (release = resolve));
      fake.handlers.customLogGet = async params => {
        await held;
        return get(params);
      };

      const ready = host.emit({ type: 'customLogViewerReady' });
      await settle();
      await store.show('nebula', 'http.status', false);
      await store.show('nebula', 'traceId', true);
      release();
      await ready;

      assert.deepEqual(host.last('customLogViewerInit')?.payloadColumns, {
        defaults: ['orderId'],
        added: ['traceId']
      });
    });

    test('shares column changes between the real list provider and transaction viewer in both directions', async () => {
      const { open, openList, fake } = load();
      const list = await openList();
      const viewer = await open();
      list.host.clear();
      viewer.clear();
      const reads = [fake.calls.customLogList.length, fake.calls.customLogGet.length];

      await list.host.emit({ type: 'customLogsShowPayloadColumn', path: 'http.status', shown: true });
      assert.deepEqual(viewer.last('customLogViewerPayloadColumns')?.value, {
        defaults: ['orderId'],
        added: ['http.status']
      });
      list.host.clear();
      await viewer.emit({ type: 'customLogViewerShowPayloadColumn', path: 'http.status', shown: false });
      assert.deepEqual(list.host.last('customLogsPayloadColumns')?.value, { defaults: ['orderId'], added: [] });
      assert.deepEqual([fake.calls.customLogList.length, fake.calls.customLogGet.length], reads);
      list.provider.dispose();
    });

    test('updates the other open viewers of the same source without a refresh', async () => {
      const { open, fake } = load();
      const first = await open();
      const second = await open({ logId: 'a02000000000002AAA', payloadDefaults: ['http.status'] });
      const otherSource = await open({ sourceId: 'app-log' });
      second.visible = false;
      second.clear();
      otherSource.clear();
      const reads = fake.calls.customLogGet.length;

      await first.emit({ type: 'customLogViewerShowPayloadColumn', path: 'http.status', shown: true });
      await first.emit({ type: 'customLogViewerShowPayloadColumn', path: 'traceId', shown: true });

      assert.deepEqual(second.last('customLogViewerPayloadColumns')?.value, {
        defaults: ['http.status'],
        added: ['traceId']
      });
      assert.deepEqual(otherSource.posted, []);
      first.clear();
      await second.emit({ type: 'customLogViewerShowPayloadColumn', path: 'traceId', shown: false });
      assert.deepEqual(first.last('customLogViewerPayloadColumns')?.value, {
        defaults: ['orderId'],
        added: ['http.status']
      });
      assert.equal(fake.calls.customLogGet.length, reads);
    });

    test("stores the columns the user adds for the source's entries and answers with the effective list", async () => {
      const { memento, open } = load();
      const host = await open();

      await host.emit({ type: 'customLogViewerShowPayloadColumn', path: 'http.status', shown: true });
      await host.emit({ type: 'customLogViewerShowPayloadColumn', path: 'orderId', shown: true });

      assert.deepEqual(memento.values.get(STATE_KEY), { 'entry:nebula': ['http.status', 'orderId'] });
      assert.deepEqual(host.last('customLogViewerPayloadColumns'), {
        type: 'customLogViewerPayloadColumns',
        value: { defaults: ['orderId'], added: ['http.status'] }
      });
    });

    test('keeps the column the list added to the same source when it hides one of its own', async () => {
      const { memento, open } = load();
      const host = await open();
      await host.emit({ type: 'customLogViewerShowPayloadColumn', path: 'http.status', shown: true });
      memento.values.set(STATE_KEY, { 'entry:nebula': ['http.status', 'traceId'] });

      await host.emit({ type: 'customLogViewerShowPayloadColumn', path: 'http.status', shown: false });

      assert.deepEqual(memento.values.get(STATE_KEY), { 'entry:nebula': ['traceId'] });
      assert.deepEqual(host.last('customLogViewerPayloadColumns'), {
        type: 'customLogViewerPayloadColumns',
        value: { defaults: ['orderId'], added: ['traceId'] }
      });
    });

    test('copies the whole message it holds, reading a delivered entry once when it holds none', async () => {
      const { fake, clipboard, open } = load();
      const whole = `${'x'.repeat(2000)}${'y'.repeat(43050)}`;
      fake.handlers.customLogEntry = async () =>
        entryResult({ entry: { sequence: 31, message: whole, messageTruncated: true } });
      const host = await open();
      host.clear();

      const copyMessage = {
        type: 'customLogViewerCopyField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'message' }
      };
      await host.emit(copyMessage);
      await host.emit(copyMessage);

      assert.equal(fake.calls.customLogEntry.length, 1);
      assert.deepEqual(
        clipboard.map(text => text.length),
        [45050, 45050]
      );
      assert.equal(clipboard[0], whole);
      assert.equal(textOf(host).includes('yyy'), false, 'the message text stays in the host');
    });

    test('copies nothing for an entry it never delivered or a field without text', async () => {
      const { fake, clipboard, open } = load();
      const host = await open();

      await host.emit({
        type: 'customLogViewerCopyField',
        target: { kind: 'entry', entryId: 'a01000000000999AAA', key: 'message' }
      });
      for (const key of ['HttpRequestBody__c', 'Tags__c', 'Unused__c', 'payload']) {
        await host.emit({ type: 'customLogViewerCopyField', target: { kind: 'entry', entryId: ENTRY_A, key } });
      }

      assert.equal(fake.calls.customLogEntry.length, 1);
      assert.deepEqual(clipboard, []);
    });

    test('says when the entry it must copy from cannot be read', async () => {
      const { fake, clipboard, open } = load();
      fake.handlers.customLogEntry = async () => {
        throw new Error('INVALID_SESSION_ID');
      };
      const host = await open();
      host.clear();

      await host.emit({
        type: 'customLogViewerCopyField',
        target: { kind: 'entry', entryId: ENTRY_A, key: 'message' }
      });

      assert.deepEqual(clipboard, []);
      assert.deepEqual(host.last('customLogViewerError'), {
        type: 'customLogViewerError',
        scope: 'entry',
        message: 'INVALID_SESSION_ID'
      });
    });

    test('copies text through the host clipboard', async () => {
      const { clipboard, open } = load();
      const host = await open();

      await host.emit({ type: 'customLogViewerCopyText', text: 'ae12d024-5b1c-4f0e-9d5e-1b8c0d1f2a77' });
      await host.emit({ type: 'customLogViewerCopyText', text: '' });

      assert.deepEqual(clipboard, ['ae12d024-5b1c-4f0e-9d5e-1b8c0d1f2a77']);
      await settle();
    });
  });
});
