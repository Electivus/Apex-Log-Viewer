import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { ExtensionToWebviewMessage, WebviewToExtensionMessage } from '@alv/protocol/messages';
import type { OrgItem } from '@alv/protocol/types';
import type { VsCodeWebviewApi } from '../vscodeApi';
import { TailApp } from '../tail';

function renderNativeSelectsInEachTest() {
  const globalDoc = globalThis as unknown as { DocumentFragment: typeof DocumentFragment | undefined };
  const originalDocumentFragment = globalDoc.DocumentFragment;
  beforeEach(() => {
    globalDoc.DocumentFragment = undefined;
  });
  afterEach(() => {
    globalDoc.DocumentFragment = originalDocumentFragment;
  });
}

describe('Tail webview App', () => {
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

  function send(bus: EventTarget, message: ExtensionToWebviewMessage) {
    act(() => {
      bus.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  }

  const streamId = 'test-stream';
  const sendSnapshot = (bus: EventTarget, lines: string[], firstSeq = 0, id = streamId) =>
    send(bus, { type: 'tailSnapshot', streamId: id, firstSeq, lines });
  const sendLines = (bus: EventTarget, firstSeq: number, lines: string[], id = streamId) =>
    send(bus, { type: 'tailData', streamId: id, firstSeq, lines });
  const visibleLines = () => screen.queryAllByRole('row').map(row => [Number(row.dataset.lineSeq), row.textContent]);
  const selectedTexts = () =>
    [...document.querySelectorAll('[role="row"] > div[style*="--vscode-focusBorder"]')].map(row => row.textContent);

  it('tails logs, trims buffer, and exposes tail actions', async () => {
    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    expect(posted[0]?.type).toBe('ready');

    send(bus, { type: 'init', locale: 'pt-BR' });
    await screen.findByText('Iniciar');

    send(bus, { type: 'debugLevels', data: ['DETAILED', 'CLOUD'], active: 'DETAILED' });
    send(bus, { type: 'tailConfig', tailBufferSize: 5 });
    await act(async () => {
      await Promise.resolve();
    });

    const headerOne = '=== ApexLog 07L000001 | 2025-09-21T18:50:00.000Z | user@example.com';
    sendSnapshot(bus, [headerOne, '13:00:01.000|INFO|line-1', '13:00:02.000|DEBUG|line-2']);

    const headerTwo = '=== ApexLog 07L000002 | 2025-09-21T18:55:00.000Z | user@example.com';
    sendLines(bus, 3, [headerTwo, '13:00:03.000|USER_DEBUG|line-3', '13:00:04.000|METHOD_ENTRY|line-4']);
    sendLines(bus, 6, ['13:00:05.000|USER_DEBUG|line-5', '13:00:06.000|INFO|line-6']);

    await screen.findByText('13:00:05.000|USER_DEBUG|line-5');

    send(bus, { type: 'tailStatus', running: true });
    await screen.findByText('Parar');
    fireEvent.click(screen.getByRole('button', { name: 'Parar' }));

    send(bus, { type: 'tailStatus', running: false });
    await screen.findByText('Iniciar');
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));

    fireEvent.click(screen.getByText('13:00:03.000|USER_DEBUG|line-3'));
    const openBtn = screen.getByRole('button', { name: 'Abrir Log' });
    await waitFor(() => expect(openBtn.hasAttribute('disabled')).toBe(false));
    fireEvent.click(openBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Replay Debugger' }));
    fireEvent.click(screen.getByRole('button', { name: 'Debug Flags' }));

    fireEvent.click(screen.getByLabelText('Somente USER_DEBUG'));
    await waitFor(() => {
      expect(screen.queryByText('13:00:04.000|METHOD_ENTRY|line-4')).toBeNull();
    });
    fireEvent.click(screen.getByLabelText('Somente USER_DEBUG'));

    fireEvent.click(screen.getByLabelText('Rolagem automática'));
    fireEvent.click(screen.getByLabelText('Rolagem automática'));

    send(bus, { type: 'error', message: 'Erro de tail' });
    await screen.findByText('Erro de tail');

    sendSnapshot(bus, [], 8);
    await screen.findByText('Pressione Iniciar para acompanhar os logs.');

    await waitFor(() => {
      const types = posted.map(m => m.type);
      expect(types).toEqual(
        expect.arrayContaining(['tailStart', 'tailStop', 'tailClear', 'openLog', 'replay', 'openDebugFlags'])
      );
    });
  }, 15000);

  it('reads initial saved UI state only once across rerenders', async () => {
    const { vscode, getStateCallCount } = createVsCodeMock({ query: 'seed query' });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    expect(getStateCallCount()).toBe(1);

    send(bus, { type: 'tailStatus', running: true });
    await screen.findByText('Stop');

    expect(getStateCallCount()).toBe(1);
  });

  it('falls back to the first available debug level when the active selection changes', async () => {
    const { vscode, posted } = createVsCodeMock();
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    send(bus, { type: 'init', locale: 'en' });
    await screen.findByText('Start');

    send(bus, { type: 'debugLevels', data: ['LEGACY'], active: 'LEGACY' });
    await act(async () => {
      await Promise.resolve();
    });

    send(bus, { type: 'debugLevels', data: ['ALV_E2E'], active: undefined });
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    await waitFor(() => {
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'ALV_E2E' });
    });
  });

  it('applies an updated tail buffer size before processing immediate replayed lines', async () => {
    const { vscode } = createVsCodeMock();
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    send(bus, { type: 'init', locale: 'en' });
    await screen.findByText('Start');

    const replayLines = [
      'USER_DEBUG|keep-this-line',
      ...Array.from({ length: 10019 }, (_, index) => `USER_DEBUG|line-${index + 1}`)
    ];

    send(bus, { type: 'tailConfig', tailBufferSize: replayLines.length });
    sendSnapshot(bus, replayLines);

    fireEvent.change(screen.getByPlaceholderText('Search live logs…'), {
      target: { value: 'keep-this-line' }
    });

    await screen.findByText('USER_DEBUG|keep-this-line');
  });

  it('keeps the row of a line when older lines leave the full buffer', async () => {
    // With Auto-scroll off the view stays at the head of the buffer, where the lines leave.
    const { vscode } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    send(bus, { type: 'init', locale: 'en' });
    // The smallest buffer the panel accepts.
    send(bus, { type: 'tailConfig', tailBufferSize: 1000 });
    sendSnapshot(
      bus,
      Array.from({ length: 1000 }, (_, index) => `line-${index}`)
    );
    const rowOf = (text: string) => screen.getByText(text).closest('[role="row"]');
    const row = (await screen.findByText('line-5')).closest('[role="row"]');

    sendLines(bus, 1000, ['line-1000', 'line-1001', 'line-1002']);

    expect(screen.queryByText('line-0')).toBeNull();
    expect(rowOf('line-5')).toBe(row);
  });

  it.each([5, 1])('reconciles selection of line-%i when a hidden replay skips three lines', index => {
    const { vscode } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    send(bus, { type: 'tailConfig', tailBufferSize: 1000 });
    const lines = Array.from({ length: 1003 }, (_, i) => `line-${i}`);
    const text = `line-${index}`;
    sendSnapshot(bus, lines.slice(0, 1000)); // The log's header was already evicted.
    const line = screen.getByText(text);
    fireEvent.click(line);
    const row = line.closest('[role="row"]');
    expect(selectedTexts()).toEqual([text]);

    sendSnapshot(bus, lines.slice(3), 3);

    expect(selectedTexts()).toEqual(index === 5 ? [text] : []);
    if (index === 5) {
      expect(screen.getByText(text).closest('[role="row"]')).toBe(row);
    } else {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Replay Debugger' })).toBeDisabled();
  });

  it('displays the new contiguous suffix across a gap without selecting a matching line', () => {
    const { vscode, posted } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    const original = ['=== ApexLog 07L000001 | original', 'same body'];
    const suffix = ['=== ApexLog 07L000002 | newer', 'same body'];
    sendSnapshot(bus, original, 10);
    fireEvent.click(screen.getByText('same body'));

    sendLines(bus, 14, suffix);
    sendLines(bus, 16, ['latest']);

    expect(visibleLines()).toEqual([
      [14, suffix[0]],
      [15, 'same body'],
      [16, 'latest']
    ]);
    expect(selectedTexts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Replay Debugger' })).toBeDisabled();

    sendSnapshot(bus, [...original, 'missed 1', 'missed 2', ...suffix, 'latest'], 10);

    fireEvent.click(screen.getByRole('button', { name: 'Open Log' }));
    expect(posted).toContainEqual({ type: 'openLog', logId: '07L000001' });
  });

  it('ignores stale, duplicate, and overlapping live batches and older snapshots', () => {
    const { vscode } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    sendSnapshot(bus, ['before'], 10);
    sendLines(bus, 13, ['fresh', 'next']);

    sendLines(bus, 11, ['late']);
    sendLines(bus, 13, ['fresh', 'next']);
    sendLines(bus, 14, ['overlap', 'untrusted suffix']);
    sendSnapshot(bus, ['fresh'], 13);
    sendSnapshot(bus, ['different stream'], 50, 'another-stream');
    sendLines(bus, 50, ['different stream'], 'another-stream');
    sendLines(bus, 15, ['contiguous']);

    expect(visibleLines()).toEqual([
      [13, 'fresh'],
      [14, 'next'],
      [15, 'contiguous']
    ]);

    sendSnapshot(bus, [], 16);
    sendSnapshot(bus, ['fresh', 'next', 'contiguous'], 13);
    sendLines(bus, 15, ['late across Clear', 'overlap across Clear']);
    expect(visibleLines()).toEqual([]);
    sendLines(bus, 16, ['after Clear']);
    expect(visibleLines()).toEqual([[16, 'after Clear']]);
  });

  it('does not select a surviving copy of an evicted line with identical text', () => {
    const { vscode } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    sendSnapshot(bus, ['same body', 'same body'], 10);
    fireEvent.click(screen.getAllByText('same body')[0]!);

    sendSnapshot(bus, ['same body'], 11);

    expect(screen.getByText('same body')).toBeInTheDocument();
    expect(selectedTexts()).toEqual([]);
  });

  it('restores the right duplicate after remount and opens or replays only its log', () => {
    const { vscode, getSavedState, posted } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    const view = render(<TailApp vscode={vscode} messageBus={bus} />);
    const lines = ['=== ApexLog 07L000001 | first', 'same body', '=== ApexLog 07L000002 | second', 'same body'];
    sendSnapshot(bus, ['older', ...lines], 10);
    fireEvent.click(screen.getAllByText('same body')[1]!);

    expect(JSON.stringify(getSavedState())).not.toMatch(/same body|ApexLog|07L000002/);
    view.unmount();
    const remountedBus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={remountedBus} />);
    sendLines(remountedBus, 15, ['live before replay']);
    sendLines(remountedBus, 16, ['more live before replay']);
    expect(visibleLines()).toEqual([
      [15, 'live before replay'],
      [16, 'more live before replay']
    ]);
    expect(selectedTexts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeDisabled();

    const replay = [...lines, 'live before replay', 'more live before replay'];
    sendSnapshot(remountedBus, replay, 11);
    sendSnapshot(remountedBus, replay, 11); // Repeating the authoritative replay is harmless.

    expect(selectedTexts()).toEqual(['same body']);
    fireEvent.click(screen.getByRole('button', { name: 'Open Log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Replay Debugger' }));
    expect(posted.filter(message => message.type === 'openLog' || message.type === 'replay')).toEqual([
      { type: 'openLog', logId: '07L000002' },
      { type: 'replay', logId: '07L000002' }
    ]);
  });

  it.each(['clear', 'new host', 'legacy state'])('does not restore a stale selection after %s', boundary => {
    const lines = ['=== ApexLog 07L000001 | original', 'same line'];
    const { vscode } = createVsCodeMock({ autoScroll: false, selectedIndex: 1 });
    const bus = new EventTarget();
    const view = render(<TailApp vscode={vscode} messageBus={bus} />);
    if (boundary !== 'legacy state') {
      sendSnapshot(bus, lines);
      fireEvent.click(screen.getByText('same line'));
      expect(selectedTexts()).toEqual(['same line']);
    }
    if (boundary === 'clear') {
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      sendSnapshot(bus, [], 2);
      sendLines(bus, 2, lines);
    } else if (boundary === 'new host') {
      view.unmount();
      const newBus = new EventTarget();
      render(<TailApp vscode={vscode} messageBus={newBus} />);
      sendSnapshot(newBus, lines, 0, 'another-stream');
    } else {
      sendSnapshot(bus, lines);
    }

    expect(screen.getByText('same line')).toBeInTheDocument();
    expect(selectedTexts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeDisabled();
  });

  it('drops the rows of a missed Clear at the replay after a contiguous live batch, and keeps a plain append', () => {
    const { vscode } = createVsCodeMock({ autoScroll: false });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    const cleared = ['=== ApexLog 07L000001 | cleared', 'cleared body'];
    const appended = ['=== ApexLog 07L000002 | appended', 'appended body'];
    sendLines(bus, 0, cleared);
    fireEvent.click(screen.getByText('cleared body'));
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeEnabled();

    sendLines(bus, 2, appended);
    expect(selectedTexts()).toEqual(['cleared body']);
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeEnabled();

    sendSnapshot(bus, appended, 2);
    expect(visibleLines()).toEqual([
      [2, appended[0]],
      [3, 'appended body']
    ]);
    expect(selectedTexts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Open Log' })).toBeDisabled();
  });

  describe('escaped pipes', () => {
    const lines = [
      '10:22:43.0 (959762)|USER_DEBUG|[1]|DEBUG|order=42&#124;status=FAILED',
      '10:22:43.0 (1073642)|USER_DEBUG|[2]|ERROR|order=43&#124;status=FAILED',
      'line2&#124;y<z',
      '10:22:43.0 (1093570)|USER_DEBUG|[4]|ERROR|literal=&amp;#124;',
      "Execute Anonymous: String sourceLiteral = 'in-source=&#124;';"
    ];

    async function renderTail() {
      const { vscode } = createVsCodeMock();
      const bus = new EventTarget();
      render(<TailApp vscode={vscode} messageBus={bus} />);
      send(bus, { type: 'init', locale: 'en' });
      sendSnapshot(bus, lines);
      await screen.findAllByRole('row');
    }

    const rowTexts = () => screen.getAllByRole('row').map(row => row.textContent);

    it('shows the pipes the developer wrote without colors', async () => {
      await renderTail();

      expect(rowTexts()).toEqual([
        '10:22:43.0 (959762)|USER_DEBUG|[1]|DEBUG|order=42|status=FAILED',
        '10:22:43.0 (1073642)|USER_DEBUG|[2]|ERROR|order=43|status=FAILED',
        'line2|y<z',
        '10:22:43.0 (1093570)|USER_DEBUG|[4]|ERROR|literal=&amp;#124;',
        "Execute Anonymous: String sourceLiteral = 'in-source=&#124;';"
      ]);
    });

    it('shows the pipes the developer wrote with colors', async () => {
      await renderTail();
      fireEvent.click(screen.getByRole('switch', { name: 'Color' }));

      expect(rowTexts()).toEqual([
        '10:22:43.0 (959762) | USER_DEBUG | [debug] | order=42|status=FAILED',
        '10:22:43.0 (1073642) | USER_DEBUG | [2]|ERROR|order=43|status=FAILED',
        'line2|y<z',
        '10:22:43.0 (1093570) | USER_DEBUG | [4]|ERROR|literal=&amp;#124;',
        "Execute Anonymous: String sourceLiteral = 'in-source=&#124;';"
      ]);
    });

    it('finds a line by the text it shows and by the text in the log', async () => {
      await renderTail();
      const search = screen.getByPlaceholderText('Search live logs…');

      fireEvent.change(search, { target: { value: 'order=42|status' } });
      expect(rowTexts()).toEqual(['10:22:43.0 (959762)|USER_DEBUG|[1]|DEBUG|order=42|status=FAILED']);

      fireEvent.change(search, { target: { value: 'order=43&#124;status' } });
      expect(rowTexts()).toEqual(['10:22:43.0 (1073642)|USER_DEBUG|[2]|ERROR|order=43|status=FAILED']);
    });
  });

  it('pauses Auto-scroll when the user scrolls up and resumes it at the bottom', async () => {
    const { vscode, getSavedState } = createVsCodeMock();
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    send(bus, { type: 'init', locale: 'en' });
    sendSnapshot(
      bus,
      Array.from({ length: 40 }, (_, i) => `13:00:${String(i).padStart(2, '0')}.000|INFO|line-${i}`)
    );
    await screen.findAllByRole('row');

    const autoScroll = screen.getByRole('switch', { name: 'Auto-scroll' });
    expect(autoScroll).toHaveAttribute('aria-checked', 'true');

    const list = screen.getByRole('list');
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 });
    const scrollListTo = (top: number) => {
      act(() => {
        list.scrollTop = top;
        fireEvent.scroll(list);
      });
    };

    scrollListTo(300);
    await waitFor(() => expect(autoScroll).toHaveAttribute('aria-checked', 'false'));
    expect((getSavedState() as any)?.autoScroll).toBe(false);

    scrollListTo(800);
    await waitFor(() => expect(autoScroll).toHaveAttribute('aria-checked', 'true'));
    expect((getSavedState() as any)?.autoScroll).toBe(true);
  });

  it('keeps all the text of a line that is not a log event when Color is on', async () => {
    const { vscode } = createVsCodeMock({ colorize: true });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);
    send(bus, { type: 'init', locale: 'en' });

    const header =
      '=== ApexLog 07L000000000001AAA | 2026-11-07T18:26:46.000+0000 | /services/data/v60.0/tooling/executeAnonymous | Success | 1415';
    // The log does not escape the source that Execute Anonymous echoes, so `&#124;` is what the developer wrote.
    const sourceEcho = "Execute Anonymous: System.debug('order=42|status=FAILED&#124;X');";
    sendSnapshot(bus, [header, sourceEcho, '18:26:46.120 (177599203)|USER_DEBUG|[1]|DEBUG|ok']);

    await screen.findAllByRole('row');
    expect(screen.getAllByRole('row').map(row => row.textContent)).toEqual([
      header,
      sourceEcho,
      '18:26:46.120 (177599203) | USER_DEBUG | [debug] | ok'
    ]);
  });

  it('restores and persists tail UI state through the VS Code webview api', async () => {
    const { vscode, posted, getSavedState } = createVsCodeMock({
      query: 'persisted tail query',
      onlyUserDebug: true,
      autoScroll: false,
      colorize: true,
      debugLevelByOrg: { 'user@example.com': 'CLOUD' }
    });
    const bus = new EventTarget();
    render(<TailApp vscode={vscode} messageBus={bus} />);

    send(bus, { type: 'init', locale: 'en' });
    send(bus, { type: 'orgs', data: [{ username: 'user@example.com' }], selected: 'user@example.com' });
    send(bus, { type: 'debugLevels', data: ['DETAILED', 'CLOUD'], active: 'DETAILED' });
    await screen.findByText('Start');

    const searchInput = screen.getByPlaceholderText('Search live logs…') as HTMLInputElement;
    expect(searchInput.value).toBe('persisted tail query');

    fireEvent.change(searchInput, { target: { value: 'updated tail query' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    await waitFor(() => {
      expect((getSavedState() as any)?.query).toBe('updated tail query');
      expect((getSavedState() as any)?.onlyUserDebug).toBe(true);
      expect((getSavedState() as any)?.autoScroll).toBe(false);
      expect((getSavedState() as any)?.colorize).toBe(true);
    });

    await waitFor(() => {
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'CLOUD' });
    });
  });

  describe('debug level per org', () => {
    const orgA = 'a@example.com';
    const orgB = 'b@example.com';
    const orgs: OrgItem[] = [
      { username: orgA, alias: 'Org A', isDefaultUsername: true },
      { username: orgB, alias: 'Org B' }
    ];
    const levelsOnA = ['ALV_E2E', 'SFDC_DevConsole'];
    const levelsOnB = ['SFDC_DevConsole'];

    renderNativeSelectsInEachTest();

    const levelSelect = () => screen.getByTestId('tail-debug-level') as HTMLSelectElement;
    const pickLevel = (level: string) => fireEvent.change(levelSelect(), { target: { value: level } });
    const pressStart = () => fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    function renderTail(initialState?: unknown) {
      const mock = createVsCodeMock(initialState);
      const bus = new EventTarget();
      const view = render(<TailApp vscode={mock.vscode} messageBus={bus} />);
      send(bus, { type: 'init', locale: 'en' });
      return { ...mock, ...view, bus };
    }

    function hostShows(bus: EventTarget, org: string, levels: string[], active?: string) {
      send(bus, { type: 'orgs', data: orgs, selected: org });
      send(bus, { type: 'debugLevels', data: levels, active });
    }

    function switchOrg(bus: EventTarget, org: string, levels: string[], active?: string) {
      fireEvent.change(screen.getByLabelText('Org'), { target: { value: org } });
      hostShows(bus, org, levels, active);
    }

    it.each([
      { pick: 'ALV_E2E', activeOnA: 'ALV_E2E' },
      { pick: 'ALV_E2E', activeOnA: 'SFDC_DevConsole' },
      { pick: 'SFDC_DevConsole', activeOnA: 'ALV_E2E' }
    ])('keeps $pick through a round trip to another org when A is active at $activeOnA', ({ pick, activeOnA }) => {
      const { bus, posted } = renderTail();
      hostShows(bus, orgA, levelsOnA, activeOnA);
      pickLevel(pick);

      switchOrg(bus, orgB, levelsOnB, 'SFDC_DevConsole');
      expect(levelSelect().value).toBe('SFDC_DevConsole');

      switchOrg(bus, orgA, levelsOnA, activeOnA);
      expect(levelSelect().value).toBe(pick);

      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: pick });
    });

    it('does not carry a pick to another org that has the same level', () => {
      const { bus, posted } = renderTail();
      hostShows(bus, orgA, levelsOnA, 'SFDC_DevConsole');
      pickLevel('ALV_E2E');

      switchOrg(bus, orgB, levelsOnA, 'SFDC_DevConsole');

      expect(levelSelect().value).toBe('SFDC_DevConsole');
      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'SFDC_DevConsole' });
    });

    it('keeps a pick when the level reply of another org arrives late', () => {
      const { bus } = renderTail();
      hostShows(bus, orgA, levelsOnA, 'SFDC_DevConsole');
      pickLevel('ALV_E2E');
      switchOrg(bus, orgB, levelsOnB, 'SFDC_DevConsole');

      fireEvent.change(screen.getByLabelText('Org'), { target: { value: orgA } });
      send(bus, { type: 'orgs', data: orgs, selected: orgA });
      send(bus, { type: 'debugLevels', data: levelsOnB, active: 'SFDC_DevConsole' });
      send(bus, { type: 'debugLevels', data: levelsOnA, active: 'SFDC_DevConsole' });

      expect(levelSelect().value).toBe('ALV_E2E');
    });

    it("does not carry another org's fallback back when nothing was picked", () => {
      const { bus } = renderTail();
      hostShows(bus, orgA, levelsOnA, 'ALV_E2E');

      switchOrg(bus, orgB, levelsOnB, 'SFDC_DevConsole');
      switchOrg(bus, orgA, levelsOnA, 'ALV_E2E');

      expect(levelSelect().value).toBe('ALV_E2E');
    });

    it('reads the remembered level when the org arrives after the levels', () => {
      const { bus } = renderTail({ debugLevelByOrg: { [orgA]: 'ALV_E2E' } });
      send(bus, { type: 'orgs', data: [], selected: undefined });
      send(bus, { type: 'debugLevels', data: levelsOnA, active: 'SFDC_DevConsole' });
      expect(levelSelect().value).toBe('SFDC_DevConsole');

      send(bus, { type: 'orgs', data: orgs, selected: orgA });

      expect(levelSelect().value).toBe('ALV_E2E');
    });

    it('honors a pick made while no org is known', () => {
      const { bus, posted } = renderTail();
      send(bus, { type: 'debugLevels', data: levelsOnA, active: 'ALV_E2E' });

      pickLevel('SFDC_DevConsole');

      expect(levelSelect().value).toBe('SFDC_DevConsole');
      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'SFDC_DevConsole' });
    });

    it('returns to the active level when the Select placeholder is chosen', () => {
      const { bus, posted } = renderTail();
      hostShows(bus, orgA, levelsOnA, 'SFDC_DevConsole');
      pickLevel('ALV_E2E');

      pickLevel('');

      expect(levelSelect().value).toBe('SFDC_DevConsole');
      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'SFDC_DevConsole' });
    });

    it('falls back to the active level, then the first level, when the remembered level was deleted', () => {
      const { bus, posted } = renderTail();
      hostShows(bus, orgA, ['ALV_E2E', 'FINE', 'SFDC_DevConsole'], 'FINE');
      pickLevel('ALV_E2E');

      hostShows(bus, orgA, ['FINE', 'SFDC_DevConsole'], 'SFDC_DevConsole');
      expect(levelSelect().value).toBe('SFDC_DevConsole');

      hostShows(bus, orgA, ['FINE', 'SFDC_DevConsole'], undefined);
      expect(levelSelect().value).toBe('FINE');

      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'FINE' });
    });

    it('keeps the level Start used after the trace flag expires', () => {
      const { bus, posted } = renderTail();
      hostShows(bus, orgA, levelsOnA, 'SFDC_DevConsole');
      pressStart();
      expect(posted).toContainEqual({ type: 'tailStart', debugLevel: 'SFDC_DevConsole' });

      hostShows(bus, orgA, levelsOnA, 'ALV_E2E');

      expect(levelSelect().value).toBe('SFDC_DevConsole');
    });

    it('restores the level of each org after a reload', () => {
      const first = renderTail();
      hostShows(first.bus, orgA, levelsOnA, 'SFDC_DevConsole');
      pickLevel('ALV_E2E');
      switchOrg(first.bus, orgB, ['FINE', 'SFDC_DevConsole'], 'SFDC_DevConsole');
      pickLevel('FINE');
      const saved = first.getSavedState();
      first.unmount();

      const second = renderTail(saved);
      hostShows(second.bus, orgB, ['FINE', 'SFDC_DevConsole'], 'SFDC_DevConsole');
      expect(levelSelect().value).toBe('FINE');

      switchOrg(second.bus, orgA, levelsOnA, 'SFDC_DevConsole');
      expect(levelSelect().value).toBe('ALV_E2E');
    });

    it.each([
      { debugLevel: 'SFDC_DevConsole' },
      { debugLevelByOrg: 'SFDC_DevConsole' },
      { debugLevelByOrg: null },
      { debugLevelByOrg: { [orgA]: 7 } }
    ])('opens on the active level with the persisted state %j', persisted => {
      const { bus } = renderTail(persisted);

      hostShows(bus, orgA, levelsOnA, 'ALV_E2E');

      expect(levelSelect().value).toBe('ALV_E2E');
    });
  });
});
