import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { ExtensionToWebviewMessage, WebviewToExtensionMessage } from '@alv/protocol/messages';
import type { VsCodeWebviewApi } from '../vscodeApi';
import { LogsApp } from '../main';

describe('Logs webview App', () => {
  function createVsCodeMock(initialState?: unknown) {
    const posted: WebviewToExtensionMessage[] = [];
    let savedState = initialState;
    let getStateCallCount = 0;
    const vscode: VsCodeWebviewApi<WebviewToExtensionMessage> = {
      postMessage: msg => {
        posted.push(msg);
      },
      getState: () => {
        getStateCallCount += 1;
        return savedState as any;
      },
      setState: state => {
        savedState = state;
      }
    };
    return {
      vscode,
      posted,
      getSavedState: () => savedState,
      getStateCallCount: () => getStateCallCount
    };
  }

  function sendMessage(bus: EventTarget, message: ExtensionToWebviewMessage) {
    act(() => {
      bus.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('responds to extension messages and exposes key actions', async () => {
    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    expect(posted[0]).toEqual({ type: 'ready' });

    sendMessage(bus, { type: 'init', locale: 'pt-BR', fullLogSearchEnabled: true });
    await screen.findByText('Atualizar');

    sendMessage(bus, { type: 'loading', value: true });
    await screen.findAllByText('Carregando…');

    sendMessage(bus, {
      type: 'orgs',
      data: [{ username: 'user@example.com', alias: 'Dev', isDefaultUsername: true }],
      selected: 'user@example.com'
    });

    sendMessage(bus, { type: 'error', message: 'Falhou ao carregar' });
    await screen.findByText('Falhou ao carregar');

    const baseLogs = [
      {
        Id: '07L000000000001AA',
        StartTime: '2025-09-21T18:40:00.000Z',
        Operation: 'ExecuteAnonymous',
        Application: 'Developer Console',
        DurationMilliseconds: 125,
        Status: 'Success',
        Request: 'XYZ',
        LogLength: 2048,
        LogUser: { Name: 'Alice' }
      },
      {
        Id: '07L000000000002AA',
        StartTime: '2025-09-21T18:45:00.000Z',
        Operation: 'Test.run',
        Application: 'VS Code',
        DurationMilliseconds: 220,
        Status: 'Success',
        Request: 'ABC',
        LogLength: 512,
        LogUser: { Name: 'Bob' }
      }
    ];

    sendMessage(bus, { type: 'logs', data: baseLogs, hasMore: true });
    sendMessage(bus, { type: 'loading', value: false });
    await waitFor(() => {
      expect(screen.queryByText('Falhou ao carregar')).toBeNull();
    });

    sendMessage(bus, {
      type: 'warning',
      message: 'sourceApiVersion 66.0 > org max 64.0; falling back to 64.0'
    });
    await screen.findByText('Aviso:');
    await screen.findByText('sourceApiVersion 66.0 > org max 64.0; falling back to 64.0');

    await screen.findByText('ExecuteAnonymous');
    await screen.findByText('Test.run');

    sendMessage(bus, {
      type: 'appendLogs',
      data: [
        {
          Id: '07L000000000003AA',
          StartTime: '2025-09-21T18:55:00.000Z',
          Operation: 'BatchJob',
          Application: 'Salesforce',
          DurationMilliseconds: 75,
          Status: 'Success',
          Request: 'REQ',
          LogLength: 4096,
          LogUser: { Name: 'Alice' }
        }
      ],
      hasMore: false
    });

    await screen.findByText('BatchJob');

    const searchInput = screen.getByLabelText('Buscar logs…');
    fireEvent.change(searchInput, { target: { value: 'error' } });
    await waitFor(() => {
      expect(posted.some(msg => msg.type === 'searchQuery' && msg.value === 'error')).toBe(true);
    });
    sendMessage(bus, {
      type: 'searchMatches',
      query: 'error',
      logIds: ['07L000000000001AA'],
      snippets: {
        '07L000000000001AA': {
          text: '...error line in body...',
          ranges: [[3, 8]]
        }
      },
      pendingLogIds: []
    });
    await screen.findByText('ExecuteAnonymous');
    const highlight = await screen.findByText('error', { selector: 'mark' });
    expect(highlight).toBeInTheDocument();

    const repeatedSearchCount = posted.filter(msg => msg.type === 'searchQuery' && msg.value === 'error').length;
    sendMessage(bus, { type: 'searchStatus', state: 'loading' });
    await screen.findByText('Preparando resultados da busca…');
    sendMessage(bus, { type: 'searchStatus', state: 'idle' });
    await waitFor(() => {
      expect(screen.queryByText('Preparando resultados da busca…')).toBeNull();
    });
    sendMessage(bus, {
      type: 'searchMatches',
      query: 'error',
      logIds: [],
      snippets: {},
      pendingLogIds: ['07L000000000001AA', '07L000000000002AA']
    });
    await screen.findByText('Aguardando o download de 2 logs…');

    fireEvent.paste(searchInput);
    await waitFor(() => {
      const searchMessages = posted.filter(msg => msg.type === 'searchQuery' && msg.value === 'error');
      expect(searchMessages.length).toBeGreaterThan(repeatedSearchCount);
    });

    fireEvent.change(searchInput, { target: { value: 'Sem resultados' } });
    await waitFor(() => {
      expect(posted.some(msg => msg.type === 'searchQuery' && msg.value === 'Sem resultados')).toBe(true);
    });
    sendMessage(bus, { type: 'searchMatches', query: 'Sem resultados', logIds: [], snippets: {} });
    await screen.findByText('Nenhum log encontrado.');
    fireEvent.change(searchInput, { target: { value: '' } });
    sendMessage(bus, { type: 'searchMatches', query: '', logIds: [], snippets: {} });
    await screen.findByText('ExecuteAnonymous');

    const timeHeader = screen.getByRole('columnheader', { name: /Tempo/i });
    const timeButton = within(timeHeader).getByRole('button');
    fireEvent.click(timeButton);
    await waitFor(() => {
      expect(screen.getByRole('columnheader', { name: /Tempo/i }).getAttribute('aria-sort')).toBe('ascending');
    });

    const openButtons = await screen.findAllByRole('button', { name: 'Abrir' });
    fireEvent.click(openButtons[0]!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Apex Replay' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Debug Flags' }));
    fireEvent.click(screen.getByRole('button', { name: 'Baixar todos os logs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));

    await waitFor(() => {
      const types = posted.map(m => m.type);
      expect(types[0]).toBe('ready');
      expect(types).toEqual(
        expect.arrayContaining(['openLog', 'replay', 'refresh', 'openDebugFlags', 'downloadAllLogs'])
      );
    });
  }, 20000);

  describe('switching orgs', () => {
    const orgs = [
      { username: 'a@example.com', alias: 'Org A' },
      { username: 'b@example.com', alias: 'Org B' }
    ];
    const row = {
      Id: '07L000000000001AAA',
      StartTime: '2026-11-07T10:00:00.000Z',
      Operation: 'Op',
      Application: 'App',
      DurationMilliseconds: 1,
      Status: 'Success',
      Request: '',
      LogLength: 10,
      LogUser: { Name: 'User A' }
    };

    function renderWithRowsOfOrgA() {
      const { vscode, posted } = createVsCodeMock();
      const bus = new EventTarget();
      render(<LogsApp vscode={vscode} messageBus={bus} />);
      sendMessage(bus, { type: 'orgs', data: orgs, selected: 'a@example.com' });
      sendMessage(bus, { type: 'logs', data: [row], hasMore: true } as ExtensionToWebviewMessage);
      return { bus, posted };
    }

    it('drops the rows of the previous org as soon as the user picks another org', async () => {
      const { posted } = renderWithRowsOfOrgA();
      await screen.findByText('User A');

      fireEvent.click(screen.getByRole('combobox'));
      fireEvent.click(within(screen.getByRole('listbox')).getByText('Org B'));

      expect(screen.queryByText('User A')).toBeNull();
      expect(posted).toContainEqual({ type: 'selectOrg', target: 'b@example.com' });
    });

    it('drops the rows when the extension selects another org', async () => {
      const { bus } = renderWithRowsOfOrgA();
      await screen.findByText('User A');

      sendMessage(bus, { type: 'orgs', data: orgs, selected: 'b@example.com' });

      await waitFor(() => expect(screen.queryByText('User A')).toBeNull());
    });

    it('keeps the rows when the extension repeats the selected org', async () => {
      const { bus } = renderWithRowsOfOrgA();
      await screen.findByText('User A');

      sendMessage(bus, { type: 'orgs', data: orgs, selected: 'a@example.com' });

      expect(screen.getByText('User A')).toBeInTheDocument();
    });
  });

  it('surfaces manual pagination when filters are active', async () => {
    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    const searchInput = screen.getByPlaceholderText('Search logs…');
    fireEvent.change(searchInput, { target: { value: 'error' } });

    const sampleLogs = [
      {
        Id: '07L00000000000AAW',
        StartTime: '2025-09-21T22:10:00.000Z',
        Operation: 'ExecuteAnonymous',
        Application: 'Developer Console',
        DurationMilliseconds: 90,
        Status: 'Success',
        Request: 'XYZ',
        LogLength: 1024,
        LogUser: { Name: 'Alice' }
      }
    ];
    sendMessage(bus, { type: 'logs', data: sampleLogs, hasMore: true });
    sendMessage(bus, { type: 'loading', value: false });

    const loadMoreButton = await screen.findByRole('button', { name: 'Load more results' });
    const baselineLoads = posted.filter(msg => msg.type === 'loadMore').length;

    fireEvent.click(loadMoreButton);

    await waitFor(() => {
      const loadCalls = posted.filter(msg => msg.type === 'loadMore').length;
      expect(loadCalls).toBeGreaterThan(baselineLoads);
    });
  });

  it('reads initial saved UI state only once across rerenders', async () => {
    const { vscode, getStateCallCount } = createVsCodeMock({ query: 'seed query' });
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    expect(getStateCallCount()).toBe(1);

    sendMessage(bus, { type: 'loading', value: true });
    await screen.findAllByText('Loading…');

    expect(getStateCallCount()).toBe(1);
  });

  it('surfaces manual pagination even when no filters are active', async () => {
    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    const sampleLogs = [
      {
        Id: '07L00000000000AAW',
        StartTime: '2025-09-21T22:10:00.000Z',
        Operation: 'ExecuteAnonymous',
        Application: 'Developer Console',
        DurationMilliseconds: 90,
        Status: 'Success',
        Request: 'XYZ',
        LogLength: 1024,
        LogUser: { Name: 'Alice' }
      }
    ];
    sendMessage(bus, { type: 'logs', data: sampleLogs, hasMore: true });
    sendMessage(bus, { type: 'loading', value: false });

    const loadMoreButton = await screen.findByRole('button', { name: 'Load more logs' });
    const baselineLoads = posted.filter(msg => msg.type === 'loadMore').length;

    fireEvent.click(loadMoreButton);

    await waitFor(() => {
      const loadCalls = posted.filter(msg => msg.type === 'loadMore').length;
      expect(loadCalls).toBeGreaterThan(baselineLoads);
    });
  });

  it('posts sanitized telemetry messages for search and filters', async () => {
    jest.useFakeTimers();

    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    sendMessage(bus, {
      type: 'logs',
      data: [
        {
          Id: '07L00000000000AAW',
          StartTime: '2025-09-21T22:10:00.000Z',
          Operation: 'ExecuteAnonymous',
          Application: 'Developer Console',
          DurationMilliseconds: 90,
          Status: 'Success',
          Request: 'XYZ',
          LogLength: 1024,
          LogUser: { Name: 'Alice' }
        }
      ],
      hasMore: false
    });
    sendMessage(bus, { type: 'loading', value: false });

    const searchInput = screen.getByPlaceholderText('Search logs…');
    fireEvent.change(searchInput, { target: { value: 'error' } });

    await act(async () => {
      jest.advanceTimersByTime(400);
    });

    expect(posted).toEqual(
      expect.arrayContaining([{ type: 'trackLogsSearch', outcome: 'searched', queryLength: '4-10' } as any])
    );

    const errorsOnlySwitch = screen.getByTestId('logs-errors-only-switch');
    fireEvent.click(errorsOnlySwitch);

    await waitFor(() => {
      expect(posted).toEqual(
        expect.arrayContaining([
          {
            type: 'trackLogsFilter',
            outcome: 'changed',
            hasUser: false,
            hasOperation: false,
            hasStatus: false,
            hasCodeUnit: false,
            errorsOnly: true,
            activeCount: 1
          } as any
        ])
      );
    });
  });

  describe('search query posting', () => {
    function renderSearch(initialState?: unknown) {
      jest.useFakeTimers();
      const { vscode, posted } = createVsCodeMock(initialState);
      const bus = new EventTarget();
      const view = render(<LogsApp vscode={vscode} messageBus={bus} />);
      const searchInput = screen.getByLabelText('Search logs…');
      return {
        view,
        bus,
        searchInput,
        visibleLogIds: () =>
          screen
            .queryAllByRole('row')
            .map(row => row.getAttribute('data-log-id'))
            .filter(Boolean),
        searchQueries: () => posted.filter(msg => msg.type === 'searchQuery'),
        type: (value: string) => fireEvent.change(searchInput, { target: { value } }),
        advance: (ms: number) =>
          act(() => {
            jest.advanceTimersByTime(ms);
          })
      };
    }

    it('posts one search after the user pauses typing', () => {
      const { searchInput, searchQueries, type, advance } = renderSearch();
      const word = 'exception';
      for (let length = 1; length <= word.length; length++) {
        type(word.slice(0, length));
        advance(50);
      }

      expect((searchInput as HTMLInputElement).value).toBe('exception');
      advance(249);
      expect(searchQueries()).toEqual([]);
      advance(1);
      expect(searchQueries()).toEqual([{ type: 'searchQuery', value: 'exception' }]);
    });

    it('posts a cleared query immediately and drops the pending search', () => {
      const { searchQueries, type, advance } = renderSearch();
      type('abc');
      advance(300);
      type('abcd');
      advance(100);
      type('');

      const expected = [
        { type: 'searchQuery', value: 'abc' },
        { type: 'searchQuery', value: '' }
      ];
      expect(searchQueries()).toEqual(expected);
      advance(300);
      expect(searchQueries()).toEqual(expected);
    });

    it('does not repost the query the extension already has', () => {
      const { searchQueries, type, advance } = renderSearch();
      type('abc');
      advance(300);
      type('abcd');
      advance(100);
      type('abc');
      advance(300);
      expect(searchQueries()).toEqual([{ type: 'searchQuery', value: 'abc' }]);

      type('abcd');
      advance(300);
      expect(searchQueries()).toEqual([
        { type: 'searchQuery', value: 'abc' },
        { type: 'searchQuery', value: 'abcd' }
      ]);
    });

    it('re-runs the current query when pasting the same text', () => {
      const { searchInput, searchQueries, type, advance } = renderSearch();
      type('error');
      advance(300);
      fireEvent.paste(searchInput);
      advance(0);

      expect(searchQueries()).toEqual([
        { type: 'searchQuery', value: 'error' },
        { type: 'searchQuery', value: 'error' }
      ]);
    });

    it('sends restored search text to the extension once', () => {
      const { searchInput, searchQueries, advance } = renderSearch({ query: 'body marker' });
      advance(300);

      expect((searchInput as HTMLInputElement).value).toBe('body marker');
      expect(searchQueries()).toEqual([{ type: 'searchQuery', value: 'body marker' }]);
    });

    it.each([{ query: '' }, { query: '   ' }, undefined])('sends no search when the restored state is %j', state => {
      const { searchQueries, advance } = renderSearch(state);
      advance(300);

      expect(searchQueries()).toEqual([]);
    });

    function renderSearchWithBodyMatch() {
      const search = renderSearch();
      const logs = [
        {
          Id: '07L00000000000AAA',
          StartTime: '2025-09-21T18:40:00.000Z',
          Operation: 'Alpha.run',
          Application: 'Developer Console',
          DurationMilliseconds: 10,
          Status: 'Success',
          Request: 'REQ',
          LogLength: 100,
          LogUser: { Name: 'Ann' }
        },
        {
          Id: '07L00000000000BBB',
          StartTime: '2025-09-21T18:45:00.000Z',
          Operation: 'Beta.run',
          Application: 'Developer Console',
          DurationMilliseconds: 20,
          Status: 'Success',
          Request: 'REQ',
          LogLength: 200,
          LogUser: { Name: 'Ben' }
        }
      ];
      sendMessage(search.bus, { type: 'init', locale: 'en', fullLogSearchEnabled: true });
      sendMessage(search.bus, { type: 'logs', data: logs, hasMore: false });
      search.type('foo');
      search.advance(300);
      sendMessage(search.bus, {
        type: 'searchMatches',
        query: 'foo',
        logIds: ['07L00000000000BBB'],
        snippets: {},
        pendingLogIds: ['07L00000000000AAA']
      });
      expect(search.visibleLogIds()).toEqual(['07L00000000000BBB']);
      expect(screen.queryByText('Waiting for 1 log to finish downloading…')).not.toBeNull();
      return search;
    }

    it('hides rows matched by the previous query as soon as the query changes', () => {
      const { bus, visibleLogIds, searchQueries, type } = renderSearchWithBodyMatch();
      type('bar');

      expect(searchQueries()).toEqual([{ type: 'searchQuery', value: 'foo' }]);
      expect(visibleLogIds()).toEqual([]);
      expect(screen.queryByText('Waiting for 1 log to finish downloading…')).toBeNull();

      sendMessage(bus, { type: 'searchMatches', query: 'foo', logIds: ['07L00000000000BBB'], snippets: {} });
      expect(visibleLogIds()).toEqual([]);
    });

    it('shows the matches again when the query returns to the posted one', () => {
      const { visibleLogIds, searchQueries, type, advance } = renderSearchWithBodyMatch();
      type('food');
      expect(visibleLogIds()).toEqual([]);
      advance(100);
      type('foo');
      advance(300);

      expect(searchQueries()).toEqual([{ type: 'searchQuery', value: 'foo' }]);
      expect(visibleLogIds()).toEqual(['07L00000000000BBB']);
    });

    it('drops the pending search on unmount', () => {
      const { view, searchQueries, type, advance } = renderSearch();
      type('abc');
      view.unmount();
      advance(300);

      expect(searchQueries()).toEqual([]);
    });
  });

  it('applies errors-only filter with progressive scan status updates', async () => {
    const { vscode } = createVsCodeMock();
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    sendMessage(bus, { type: 'init', locale: 'en', fullLogSearchEnabled: true });
    sendMessage(bus, {
      type: 'logs',
      data: [
        {
          Id: '07L00000000000EAA',
          StartTime: '2025-09-21T20:00:00.000Z',
          Operation: 'ErrorCandidate',
          Application: 'VS Code',
          DurationMilliseconds: 50,
          Status: 'Success',
          Request: 'ERR',
          LogLength: 300,
          LogUser: { Name: 'Alice' }
        },
        {
          Id: '07L00000000000FAA',
          StartTime: '2025-09-21T20:01:00.000Z',
          Operation: 'NormalCandidate',
          Application: 'VS Code',
          DurationMilliseconds: 40,
          Status: 'Success',
          Request: 'OK',
          LogLength: 200,
          LogUser: { Name: 'Bob' }
        }
      ],
      hasMore: false
    });
    sendMessage(bus, { type: 'loading', value: false });
    await screen.findByText('ErrorCandidate');
    await screen.findByText('NormalCandidate');

    sendMessage(bus, { type: 'logHead', logId: '07L00000000000EAA', hasErrors: true } as any);
    sendMessage(bus, {
      type: 'logHead',
      logId: '07L00000000000EAA',
      primaryReason: 'Validation failure'
    } as any);
    sendMessage(bus, { type: 'errorScanStatus', state: 'running', processed: 1, total: 2, errorsFound: 1 });
    await screen.findByText('Scanning logs for errors… (1/2, found: 1)');

    const toggle = screen.getByRole('switch', { name: 'Errors only' });
    fireEvent.click(toggle);

    await screen.findByText('ErrorCandidate');
    expect(screen.queryByText('NormalCandidate')).toBeNull();
    expect(screen.getByText('Error')).toBeInTheDocument();
    expect(screen.getByText('Validation failure')).toBeInTheDocument();
  });

  it('ignores deprecated code unit state and does not expose the code unit filter', async () => {
    const deprecatedFilterKey = ['filter', 'Code', 'Unit'].join('');
    const deprecatedSortKey = ['code', 'Unit'].join('');
    const deprecatedFilterLabel = ['Code', 'Unit'].join(' ');
    const { vscode, getSavedState } = createVsCodeMock({
      query: '',
      [deprecatedFilterKey]: 'LegacyUnit',
      sortBy: deprecatedSortKey,
      sortDir: 'asc'
    });
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    expect(screen.queryByLabelText(deprecatedFilterLabel)).toBeNull();

    await waitFor(() => {
      expect((getSavedState() as any)?.[deprecatedFilterKey]).toBeUndefined();
      expect((getSavedState() as any)?.sortBy).toBe('time');
      expect((getSavedState() as any)?.sortDir).toBe('asc');
    });
  });

  it('restores and persists logs UI state through the VS Code webview api', async () => {
    const { vscode, getSavedState } = createVsCodeMock({
      query: 'persisted query',
      errorsOnly: true,
      sortBy: 'user',
      sortDir: 'asc'
    });
    const bus = new EventTarget();
    render(<LogsApp vscode={vscode} messageBus={bus} />);

    const searchInput = screen.getByLabelText('Search logs…') as HTMLInputElement;
    expect(searchInput.value).toBe('persisted query');

    fireEvent.change(searchInput, { target: { value: 'updated query' } });

    await waitFor(() => {
      expect((getSavedState() as any)?.query).toBe('updated query');
      expect((getSavedState() as any)?.errorsOnly).toBe(true);
      expect((getSavedState() as any)?.sortBy).toBe('user');
      expect((getSavedState() as any)?.sortDir).toBe('asc');
    });
  });

  describe('panel layout and behavior', () => {
    const logRow = (id: string, overrides: Record<string, unknown> = {}) => ({
      Id: id,
      StartTime: '2025-09-21T18:40:00.000Z',
      Operation: '/services/data/v60.0/tooling/executeAnonymous',
      Application: 'Developer Console',
      DurationMilliseconds: 125,
      Status: 'Success',
      Request: 'XYZ',
      LogLength: 2048,
      LogUser: { Name: 'Alice' },
      ...overrides
    });

    function renderLoaded(
      logs = [logRow('07L000000000001AA'), logRow('07L000000000002AA', { LogUser: { Name: 'Bob' } })]
    ) {
      const mock = createVsCodeMock();
      const bus = new EventTarget();
      const view = render(<LogsApp vscode={mock.vscode} messageBus={bus} />);
      sendMessage(bus, { type: 'init', locale: 'en', fullLogSearchEnabled: true });
      sendMessage(bus, { type: 'logs', data: logs as any, hasMore: false });
      return { ...mock, bus, view };
    }

    it('keeps the search box and Errors only usable while a refresh loads, and shows the loading message in the strip', () => {
      const { bus } = renderLoaded();
      sendMessage(bus, { type: 'loading', value: true });

      expect(screen.getByLabelText('Search logs…')).toBeEnabled();
      expect(screen.getByRole('switch', { name: 'Errors only' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled();
      expect(within(screen.getByTestId('logs-status-strip')).getByText('Loading…')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'Loading…' })).toBeNull();
    });

    it('posts a search typed during a refresh and filters the rows it already has', () => {
      jest.useFakeTimers();
      const { bus, posted } = renderLoaded();
      sendMessage(bus, { type: 'loading', value: true });

      fireEvent.change(screen.getByLabelText('Search logs…'), { target: { value: 'Bob' } });
      act(() => {
        jest.advanceTimersByTime(300);
      });

      expect(posted.filter(msg => msg.type === 'searchQuery')).toEqual([{ type: 'searchQuery', value: 'Bob' }]);
      const ids = screen
        .getAllByRole('row')
        .map(row => row.getAttribute('data-log-id'))
        .filter(Boolean);
      expect(ids).toEqual(['07L000000000002AA']);
    });

    it('draws the Match column only while the search has text', () => {
      const { bus } = renderLoaded();
      expect(screen.queryByRole('columnheader', { name: /^Match/ })).toBeNull();

      fireEvent.change(screen.getByLabelText('Search logs…'), { target: { value: 'Alice' } });
      expect(screen.getByRole('columnheader', { name: /^Match/ })).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Search logs…'), { target: { value: '' } });
      expect(screen.queryByRole('columnheader', { name: /^Match/ })).toBeNull();
      void bus;
    });

    it('opens the log when its row is clicked', () => {
      const { posted } = renderLoaded();
      fireEvent.click(screen.getByText('Bob'));
      expect(posted.filter(msg => msg.type === 'openLog')).toEqual([{ type: 'openLog', logId: '07L000000000002AA' }]);
    });

    it('shows the empty message in the list area, under the header', () => {
      renderLoaded([]);
      const message = screen.getByTestId('logs-empty-message');
      expect(message).toHaveTextContent('No logs found.');
      expect(screen.getByRole('columnheader', { name: /Operation/ })).toBeInTheDocument();
    });

    it('clears the User, Operation and Status filters and leaves the search and Errors only alone', () => {
      renderLoaded();
      fireEvent.change(screen.getByLabelText('Search logs…'), { target: { value: 'Alice' } });
      fireEvent.click(screen.getByRole('switch', { name: 'Errors only' }));
      const docRef = globalThis as unknown as { DocumentFragment: typeof DocumentFragment | undefined };
      const original = docRef.DocumentFragment;
      docRef.DocumentFragment = undefined;
      try {
        fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
        fireEvent.change(screen.getByLabelText('User'), { target: { value: 'Alice' } });
        fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect((screen.getByLabelText('User') as HTMLSelectElement).value).toBe('');
      } finally {
        docRef.DocumentFragment = original;
      }
      expect((screen.getByLabelText('Search logs…') as HTMLInputElement).value).toBe('Alice');
      expect(screen.getByRole('switch', { name: 'Errors only' })).toHaveAttribute('data-state', 'checked');
    });

    it('shows the error scan progress in the strip while rows are listed', () => {
      const { bus } = renderLoaded();
      sendMessage(bus, { type: 'errorScanStatus', state: 'running', processed: 1, total: 2, errorsFound: 0 });
      expect(
        within(screen.getByTestId('logs-status-strip')).getByText('Scanning logs for errors… (1/2, found: 0)')
      ).toBeInTheDocument();
    });
  });
});
