import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type {
  ExecutionMapFromWebviewMessage,
  ExecutionMapLog,
  ExecutionMapToWebviewMessage
} from '@alv/protocol/executionMapMessages';
import { ExecutionMapApp } from '../executionMap';
import {
  counters,
  enqueue,
  failure,
  logOf,
  MAX_SIZE_REACHED,
  method,
  orderActivation as main,
  provisioningJob as job,
  queries,
  run,
  startBatch,
  trigger,
  write,
  type Lines
} from './executionMapTestKit';

const START = 1_800_000_000_000;
const logFile = (logId: string, offset = 0): ExecutionMapLog => ({
  logId,
  fileName: `user_${logId}.log`,
  uri: `webview://${logId}`,
  sizeBytes: 2048,
  startedAt: START + offset
});
const stranger = logOf(run('Stranger.run()'));

/** `null` for a request that gets no answer. */
type Answer = string | Error | null;

function openApp(answers: Record<string, Answer>) {
  const bus = new EventTarget();
  const posted: ExecutionMapFromWebviewMessage[] = [];
  const vscode = {
    postMessage: (message: ExecutionMapFromWebviewMessage) => posted.push(message),
    getState: () => undefined,
    setState: () => {}
  };
  const fetched: string[] = [];
  const fetchImpl = (async (input: string, { signal }: { signal: AbortSignal }) => {
    fetched.push(input);
    const answer = answers[input.replace('webview://', '')];
    if (answer === null) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    if (answer === undefined || answer instanceof Error) {
      throw answer ?? new Error('not found');
    }
    return { ok: true, status: 200, text: async () => answer };
  }) as unknown as typeof fetch;
  render(<ExecutionMapApp vscode={vscode} messageBus={bus} fetchImpl={fetchImpl} />);
  const send = (message: ExecutionMapToWebviewMessage) =>
    act(async () => {
      bus.dispatchEvent(new MessageEvent('message', { data: message }));
    });
  return {
    posted,
    fetched,
    answers,
    init: (opened = logFile('main'), locale = 'en') => send({ type: 'executionMapInit', locale, opened }),
    nearby: (nearby: ExecutionMapLog[], omitted = 0, canDownload = false) =>
      send({ type: 'executionMapNearby', nearby, omitted, canDownload })
  };
}

const map = () => screen.getByTestId('execution-map');
const card = (name: RegExp) => within(map()).getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const details = () => screen.getByRole('complementary', { name: 'Details' });
const cycle = () => screen.getByRole('navigation', { name: 'Execution cycle' });

const sizePanel = (width: number, height: number) => Object.assign(window, { innerWidth: width, innerHeight: height });

describe('Execution Map App', () => {
  beforeEach(() => sizePanel(1440, 850));

  it('draws the opened log before the host says which logs are near', async () => {
    const app = openApp({ main });
    expect(app.posted).toEqual([{ type: 'executionMapReady' }]);
    await app.init();
    expect(card(/^Order_Enrichment, Integration Procedure, SOQL 42, 58% of the use, 36 inferred/)).toBeInTheDocument();
    expect(cycle()).toHaveTextContent('Looking for nearby logs…');
  });

  it('measures every view by the chosen limit', async () => {
    await openApp({ main }).init();
    click(/^Callouts/);
    expect(card(/^pricing\.example\.com, Callout, Callouts 1, 100% of the use/)).toBeInTheDocument();
    click('Lanes');
    expect(screen.getByText('Callouts over time')).toBeInTheDocument();
    click('Cascade');
    const grid = screen.getByRole('treegrid', { name: 'Steps in the order they ran' });
    expect(within(grid).getByText('pricing.example.com')).toBeInTheDocument();
    expect(within(grid).queryByText('PricingService')).not.toBeInTheDocument();
  });

  it('tells in the lanes the use that no line of the log states', async () => {
    await openApp({ main }).init();
    click('Lanes');
    const lane = screen.getByRole('button', { name: /^Order_Enrichment,/ });
    expect(lane.querySelectorAll('.em-inferred')).toHaveLength(2);
    expect(within(lane).getByTitle(/^Order_Enrichment: 42 \(36 inferred\) in /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^OrderItem,/ }).querySelector('.em-inferred')).toBeNull();
    expect(screen.getByText('inferred from the limit counters')).toBeInTheDocument();
  });

  it('tells a limit of 0 from a limit that the log does not have', async () => {
    const noFuture = counters({}).toString().replace('0 out of 100', '0 out of 0');
    await openApp({ main: logOf(run('Caller.run()', noFuture)) }).init();
    const soql = screen.getByRole('button', { name: /^SOQL/ });
    expect(soql).toHaveTextContent('of 0');
    expect(soql).not.toHaveTextContent('limit not in the log');
    click('Lanes');
    expect(screen.getByText('0 of 0')).toBeInTheDocument();
    click(/^Time/);
    expect(screen.getByText('Where the time went')).toBeInTheDocument();
  });

  it('switches to the limits of a package', async () => {
    await openApp({ main }).init();
    expect(card(/^FSL, Package, SOQL 0/)).toBeInTheDocument();
    click('Package FSL');
    expect(card(/^FSL, Package, SOQL of FSL 9, 100% of the use/)).toBeInTheDocument();
  });

  it('shows what the log says of a component, and goes on to what it calls', async () => {
    await openApp({ main }).init();
    fireEvent.click(card(/^Order_Enrichment/));
    expect(within(details()).getByRole('heading', { name: 'Order_Enrichment' })).toBeInTheDocument();
    fireEvent.click(within(details()).getByRole('button', { name: /^Account/ }));
    expect(details()).toHaveTextContent('System.LimitException: Too many SOQL queries: 101');
    expect(card(/^Account,/)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(details()).toHaveTextContent('What to look at first');
  });

  it('opens what a finding is about', async () => {
    await openApp({ main }).init();
    fireEvent.click(within(details()).getByRole('button', { name: /LimitException/ }));
    expect(within(details()).getByRole('heading', { name: 'Account' })).toBeInTheDocument();
  });

  it('opens the card that has the error, and not another one that the class is part of', async () => {
    const check = (...inside: Lines[]) => method('Util.check', inside);
    const save = (object: string, ...inside: Lines[]) =>
      write('Update', object, 1, trigger(object, 'AfterUpdate', check(inside)));
    const log = logOf(
      run('Caller.run()', check(), save('Account', failure('System.X: boom')), save('Case', queries(5)))
    );
    await openApp({ main: log }).init();
    fireEvent.click(within(details()).getByRole('button', { name: /boom/ }));
    expect(within(details()).getByRole('heading', { name: 'Account' })).toBeInTheDocument();
    expect(details()).toHaveTextContent('System.X: boom');
    click('Back to the findings');
    fireEvent.click(within(details()).getByRole('button', { name: /repeats the same query/ }));
    expect(within(details()).getByRole('heading', { name: 'Case' })).toBeInTheDocument();
  });

  it('details what a shared class did in the chosen card only', async () => {
    const find = (count: number) => method('Selector.find', queries(count));
    const save = (object: string, count: number) =>
      write('Update', object, 1, trigger(object, 'AfterUpdate', find(count)));
    await openApp({ main: logOf(run('Caller.run()', find(1), save('Account', 20), save('Contact', 2))) }).init();
    fireEvent.click(card(/^Contact, Object, SOQL 2,/));
    expect(within(details()).getByText('SOQL queries').closest('details')).toHaveTextContent(/^SOQL queries 22×/);
    fireEvent.click(card(/^Account, Object, SOQL 20,/));
    expect(within(details()).getByText('SOQL queries').closest('details')).toHaveTextContent(/^SOQL queries 2020×/);
  });

  it('shows the spaces that tell two queries apart', async () => {
    const texts = ['a b', 'a  b'].map(value => `SELECT Id FROM Case WHERE Subject = '${value}'`);
    await openApp({ main: logOf(run('Caller.run()', queries(3, texts[1]), queries(2, texts[0]))) }).init();
    const codes = () => [...details().querySelectorAll('code')];
    expect(codes().map(code => code.textContent)).toEqual([texts[1]]);
    expect(codes()[0]).toHaveClass('whitespace-pre-wrap');
    fireEvent.click(card(/^Caller/));
    expect(
      codes()
        .slice(0, 2)
        .map(code => code.textContent)
    ).toEqual([texts[1], texts[0]]);
    codes()
      .slice(0, 2)
      .forEach(code => expect(code).toHaveClass('whitespace-pre-wrap'));
  });

  it('counts a save whose automation runs in several visits as one write', async () => {
    const save = [
      trigger('Order', 'BeforeUpdate'),
      trigger('Account', 'AfterUpdate'),
      trigger('Order', 'AfterUpdate'),
      trigger('Account', 'AfterInsert')
    ];
    await openApp({ main: logOf(run('Caller.run()', save)) }).init();
    expect(card(/^Order,/)).toHaveAccessibleName(/written once/);
  });

  it('names the validation rule that rejected a record', async () => {
    const unit = 'Validation:Account:001';
    const reject = (rule: string) => [`VALIDATION_RULE|03d1|${rule}`, 'VALIDATION_FAIL'];
    const rules = [`CODE_UNIT_STARTED|[EXTERNAL]|${unit}`, reject('Has_Owner'), reject('Has_Date')];
    const log = logOf(run('Caller.run()', write('Update', 'Account', 1, rules, `CODE_UNIT_FINISHED|${unit}`)));
    await openApp({ main: log }).init();
    expect(details()).toHaveTextContent('Validation rule Has_Owner rejected the record');
    fireEvent.click(within(details()).getByRole('button', { name: /Has_Date/ }));
    const banners = [...details().querySelectorAll('.log-failure-banner')].map(banner => banner.textContent);
    expect(banners).toEqual([
      'Validation rule Has_Owner rejected the record',
      'Validation rule Has_Date rejected the record'
    ]);
  });

  it('marks the matches of a search and counts them', async () => {
    await openApp({ main }).init();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'handler' } });
    expect(screen.getByText('1 match')).toBeInTheDocument();
    expect(card(/^OrderItem,/)).toHaveTextContent('has OrderItemHandler');
    click('Cascade');
    expect(screen.getByText('Handler', { selector: 'mark' })).toBeInTheDocument();
  });

  it('counts each step of the cascade that a search marks', async () => {
    const calls = [method('Worker.first()'), method('Worker.first()'), method('Other.go()'), method('Worker.first()')];
    await openApp({ main: logOf(run('Caller.run()', calls)) }).init();
    click('Cascade');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'worker' } });
    expect(screen.getAllByText('Worker', { selector: 'mark' })).toHaveLength(2);
    expect(screen.getByText('2 matches')).toBeInTheDocument();
  });

  it('counts a launch among the matches where it is drawn', async () => {
    await openApp({ main }).init();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'provisioningjob' } });
    expect(screen.getByText('1 match')).toBeInTheDocument();
    click('Lanes');
    expect(screen.getByText('0 matches')).toBeInTheDocument();
  });

  it('shows equal errors of a component once, with how many there were', async () => {
    const failing = [failure('System.X: same'), failure('System.Y: other'), failure('System.X: same')];
    await openApp({ main: logOf(run('Caller.run()', write('Insert', 'Account', 1, failing))) }).init();
    fireEvent.click(card(/^Account,/));
    const banners = [...details().querySelectorAll('.log-failure-banner')].map(banner => banner.textContent);
    expect(banners).toEqual(['2× System.X: same', 'System.Y: other']);
  });

  it('moves between cards with the arrow keys and keeps one stop for Tab', async () => {
    await openApp({ main }).init();
    const entry = card(/^OrderActivationRest/);
    const stops = () =>
      within(map())
        .getAllByRole('button')
        .filter(button => button.tabIndex === 0);
    expect(stops()).toEqual([entry]);
    act(() => entry.focus());
    fireEvent.keyDown(entry, { key: 'ArrowRight' });
    expect(document.activeElement).not.toBe(entry);
    expect(stops()).toEqual([document.activeElement]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(entry);
  });

  it('zooms and fits with the keyboard', async () => {
    await openApp({ main }).init();
    const zoom = () => document.querySelector('output')!.textContent;
    fireEvent.keyDown(map(), { key: '+' });
    expect(zoom()).toBe('125%');
    fireEvent.keyDown(map(), { key: '-' });
    fireEvent.keyDown(map(), { key: '-' });
    expect(zoom()).toBe('80%');
    fireEvent.keyDown(map(), { key: '0' });
    expect(zoom()).toBe('100%');
  });

  it('goes the way that shows more, and turns only when the reader asks for a fit', async () => {
    const size = { width: 1600, height: 500 };
    jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => size.width);
    jest.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => size.height);
    const resized = new Set<() => void>();
    jest.spyOn(globalThis, 'ResizeObserver').mockImplementation(function (callback) {
      return {
        observe: () => resized.add(callback as () => void),
        unobserve: () => {},
        disconnect: () => resized.delete(callback as () => void)
      };
    });
    const left = (name: RegExp) => parseFloat(card(name).style.left);
    const goesRight = () => left(/^Integration_Log__c/) > left(/^OrderActivationRest/) + 240;
    try {
      await openApp({ main }).init();
      expect(goesRight()).toBe(false);
      Object.assign(size, { width: 400, height: 1200 });
      act(() => resized.forEach(measure => measure()));
      expect(goesRight()).toBe(false);
      click('Fit');
      expect(goesRight()).toBe(true);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('pans when dragged, and the drag chooses no card', async () => {
    await openApp({ main }).init();
    const stage = map();
    stage.setPointerCapture = () => {};
    const canvas = stage.querySelector<HTMLElement>('.em-canvas')!;
    const pointer = (type: 'pointerDown' | 'pointerMove', clientX: number, clientY: number) =>
      fireEvent[type](card(/^Order,/), { pointerId: 1, button: 0, buttons: 1, clientX, clientY });
    pointer('pointerDown', 10, 10);
    pointer('pointerMove', 12, 11);
    expect(canvas.style.transform).toBe('translate(0px, 0px) scale(1)');
    pointer('pointerMove', 50, 30);
    expect(canvas.style.transform).toBe('translate(40px, 20px) scale(1)');
    fireEvent.click(card(/^Order,/));
    expect(card(/^Order,/)).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(card(/^Order,/));
    expect(card(/^Order,/)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(stage);
    expect(card(/^Order,/)).toHaveAttribute('aria-pressed', 'false');
  });

  it('pans with a trackpad and zooms around the pointer with a mouse wheel', async () => {
    await openApp({ main }).init();
    const canvas = map().querySelector<HTMLElement>('.em-canvas')!;
    fireEvent.wheel(map(), { deltaX: 5, deltaY: 30 });
    expect(canvas.style.transform).toBe('translate(-5px, -30px) scale(1)');
    fireEvent.wheel(map(), { deltaY: -400 * Math.log(2), clientX: -5, clientY: -30 });
    expect(canvas.style.transform).toBe('translate(-5px, -30px) scale(2)');
  });

  it('opens and closes the steps of the cascade with the arrow keys', async () => {
    await openApp({ main }).init();
    click('Cascade');
    const grid = screen.getByRole('treegrid');
    const rows = () => within(grid).getAllByRole('row').length;
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    const open = rows();
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(rows()).toBe(2);
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(rows()).toBe(open);
  });

  it('links the nearby logs, drops the strangers and says what is missing', async () => {
    const app = openApp({ main, job, stranger, text: 'not a log' });
    await app.init();
    await app.nearby([logFile('stranger', 100), logFile('job', 4000), logFile('text', 5000), logFile('gone', 6000)], 3);
    fireEvent.click(await within(cycle()).findByRole('button', { name: /ProvisioningJob/ }));
    expect(cycle()).toHaveTextContent('+4 s');
    expect(cycle()).not.toHaveTextContent('Stranger');
    expect(cycle()).toHaveTextContent('2 nearby logs could not be read.');
    expect(cycle()).toHaveTextContent('3 nearby logs were left out.');
    expect(screen.getByRole('heading', { level: 1 }).parentElement).toHaveTextContent('ProvisioningJob');
    click('Open log');
    expect(app.posted.at(-1)).toEqual({ type: 'executionMapOpenLog', logId: 'job' });
  });

  it('gives up on a nearby log that never answers, later for a large one', async () => {
    jest.useFakeTimers();
    try {
      const app = openApp({ main, silent: null, large: null, job });
      await app.init();
      const pass = (milliseconds: number) => act(() => jest.advanceTimersByTimeAsync(milliseconds));
      const large = { ...logFile('large', 200), sizeBytes: 20 * 1024 * 1024 };
      await app.nearby([logFile('silent', 100), large, logFile('job', 4000)]);
      await pass(29_000);
      expect(cycle()).toHaveTextContent('Reading nearby logs: 0 of 3');
      await pass(2_000);
      expect(cycle()).toHaveTextContent('Reading nearby logs: 1 of 3');
      await pass(120_000);
      expect(cycle()).toHaveTextContent('Reading nearby logs: 1 of 3');
      await pass(20_000);
      expect(cycle()).toHaveTextContent('2 nearby logs could not be read.');
      expect(within(cycle()).getByRole('button', { name: /ProvisioningJob/ })).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('goes from a launch on the map to the transaction it started', async () => {
    const app = openApp({ main, job });
    await app.init();
    expect(within(map()).queryByRole('button', { name: /ProvisioningJob/ })).not.toBeInTheDocument();
    await app.nearby([logFile('job', 4000)]);
    await within(cycle()).findByRole('button', { name: /ProvisioningJob/ });
    act(() => card(/ProvisioningJob/).focus());
    expect(card(/ProvisioningJob/).tabIndex).toBe(0);
    fireEvent.click(card(/ProvisioningJob/));
    expect(within(cycle()).getByRole('button', { name: /ProvisioningJob/ })).toHaveAttribute('aria-current', 'true');
    expect(map()).toHaveAccessibleName('Map with 1 component');
    expect(card(/^ProvisioningJob, Entry,.*Queueable/)).toBeInTheDocument();
  });

  it('warns about what the log leaves out', async () => {
    await openApp({ main: `${main}${MAX_SIZE_REACHED}\n` }).init();
    expect(screen.getByRole('list', { name: 'About this log' })).toHaveTextContent(
      'The log is truncated. The totals may be incomplete.'
    );
  });

  it('keeps what the reader sees when the host sends the same log again', async () => {
    const app = openApp({ main, job });
    await app.init();
    fireEvent.click(card(/^Order_Enrichment/));
    click('Lanes');
    await app.init();
    await app.nearby([logFile('job', 4000)]);
    expect(await within(cycle()).findByRole('button', { name: /ProvisioningJob/ })).toBeInTheDocument();
    expect(app.fetched).toEqual(['webview://main', 'webview://job']);
    expect(screen.getByText('SOQL over time')).toBeInTheDocument();
    expect(within(details()).getByRole('heading', { name: 'Order_Enrichment' })).toBeInTheDocument();
  });

  it('tries again after a log that did not load', async () => {
    const app = openApp({ main: new Error('offline') });
    await app.init();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the log: offline');
    app.answers.main = main;
    await act(async () => click('Try again'));
    expect(map()).toBeInTheDocument();
  });

  it('says that a file is not an Apex log', async () => {
    await openApp({ main: 'hello' }).init();
    expect(screen.getByRole('alert')).toHaveTextContent('This file does not look like an Apex log.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('explains a map with a single component', async () => {
    await openApp({ main: logOf(run('Solo')) }).init();
    expect(map()).toHaveTextContent('This log has a single component.');
  });

  it('says in a small panel that the log is truncated, without opening anything', async () => {
    sizePanel(840, 470);
    await openApp({ main: `${main}${MAX_SIZE_REACHED}\n` }).init();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    const notice = within(screen.getByRole('list', { name: 'About this log' })).getByText(/Log truncated/);
    expect(notice).toHaveAttribute('title', 'The log is truncated. The totals may be incomplete.');
  });

  it('opens the details over a small panel, and closes them', async () => {
    sizePanel(840, 470);
    await openApp({ main }).init();
    const closed = () => expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    closed();
    fireEvent.click(card(/^Order_Enrichment/));
    expect(within(details()).getByRole('heading', { name: 'Order_Enrichment' })).toBeInTheDocument();
    click('Close the details');
    closed();
    expect(card(/^Order_Enrichment/)).toHaveAttribute('aria-pressed', 'false');
    click(/findings$/);
    expect(details()).toHaveTextContent('What to look at first');
    fireEvent.keyDown(document, { key: 'Escape' });
    closed();
  });

  it('folds the cycle in a small panel, and closes it once a transaction is chosen', async () => {
    sizePanel(840, 470);
    const app = openApp({ main, job });
    await app.init();
    await app.nearby([logFile('job', 4000)]);
    const toggle = await screen.findByRole('button', { name: /^Cycle: 2/ });
    const closed = () => expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    closed();
    act(() => toggle.focus());
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close the cycle' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    closed();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(within(cycle()).getByRole('button', { name: /ProvisioningJob/ }));
    closed();
    expect(screen.getByRole('heading', { level: 1 }).parentElement).toHaveTextContent('ProvisioningJob');
  });

  it('keeps the focus where the reader continues', async () => {
    sizePanel(840, 470);
    const app = openApp({ main, job });
    await app.init();
    await app.nearby([logFile('job', 4000)]);
    await screen.findByRole('button', { name: /^Cycle: 2/ });
    const press = (button: HTMLElement) => {
      act(() => button.focus());
      fireEvent.click(button);
    };
    const inDetails = (name: string | RegExp) => within(details()).getByRole('button', { name });
    const heading = (name: string) => within(details()).getByRole('heading', { level: 2, name });

    press(card(/^Order_Enrichment/));
    press(inDetails('Close the details'));
    expect(card(/^Order_Enrichment/)).toHaveFocus();

    press(screen.getByRole('button', { name: /findings$/ }));
    press(inDetails(/LimitException/));
    expect(heading('Account')).toHaveFocus();
    press(inDetails('Back to the findings'));
    expect(heading('What to look at first')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /findings$/ })).toHaveFocus();

    press(card(/ProvisioningJob/));
    expect(card(/^ProvisioningJob/)).toHaveFocus();
    press(screen.getByRole('button', { name: /^Cycle: 2/ }));
    press(within(cycle()).getByRole('button', { name: /OrderActivationRest/ }));
    expect(screen.getByRole('button', { name: /^Cycle: 2/ })).toHaveFocus();
  });

  it('leaves the focus alone when the log opens', async () => {
    await openApp({ main }).init();
    expect(document.body).toHaveFocus();
  });

  it('folds the cycle of a transaction that launched nothing', async () => {
    const app = openApp({ main: logOf(run('Solo')) });
    await app.init();
    await app.nearby([]);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    click('Cycle: 1');
    expect(cycle()).toHaveTextContent('Solo');
  });

  it('gets the missing logs from the org and keeps what the reader sees', async () => {
    const app = openApp({ main, job });
    await app.init();
    expect(cycle()).not.toHaveTextContent('No log here');
    await app.nearby([], 0, true);
    expect(cycle()).toHaveTextContent('No log here could be linked to 3 launched transactions.');
    fireEvent.click(card(/^Order_Enrichment/));
    click('Get nearby logs from the org');
    expect(app.posted.at(-1)).toEqual({ type: 'executionMapDownloadNearby' });
    expect(screen.getByRole('button', { name: 'Getting nearby logs…' })).toBeDisabled();
    await app.nearby([], 0, true);
    expect(screen.getByRole('button', { name: 'Get nearby logs from the org' })).toBeEnabled();
    await app.nearby([logFile('job', 4000)]);
    await within(cycle()).findByRole('button', { name: /ProvisioningJob/ });
    expect(cycle()).toHaveTextContent('No log here could be linked to 2 launched transactions.');
    expect(screen.queryByRole('button', { name: 'Get nearby logs from the org' })).not.toBeInTheDocument();
    expect(within(details()).getByRole('heading', { name: 'Order_Enrichment' })).toBeInTheDocument();
  });

  it('links a job that starts late, and does not say that the log of another one is missing', async () => {
    const main = logOf(run('Caller.run()', enqueue('LateJob'), enqueue('OtherJob')));
    const app = openApp({ main, late: logOf(run('LateJob')), stranger });
    await app.init();
    await app.nearby([logFile('late', 300_000), logFile('stranger', 60_000)]);
    expect(await within(cycle()).findByRole('button', { name: /LateJob/ })).toHaveTextContent('+300 s');
    expect(cycle()).toHaveTextContent('No log here could be linked to 1 launched transaction.');
    expect(screen.getByTitle(/^OtherJob, no log linked/)).toBeInTheDocument();
  });

  it('shows every transaction that one event launched, and still misses the job', async () => {
    const listener = (name: string) => {
      const unit = `${name} on Order_Done trigger event AfterInsert|__sfdc_trigger/${name}`;
      return logOf(['EXECUTION_STARTED', `CODE_UNIT_STARTED|[EXTERNAL]|01q1|${unit}`, 'EXECUTION_FINISHED']);
    };
    const launcher = logOf(run('Caller.run()', write('Insert', 'Order_Done__e'), enqueue('OtherJob')));
    const app = openApp({ main: launcher, billing: listener('Billing'), shipping: listener('Shipping') });
    await app.init();
    await app.nearby([logFile('billing', 1000), logFile('shipping', 1000)]);
    await within(cycle()).findByRole('button', { name: /Shipping/ });
    expect(card(/Billing/)).toBeInTheDocument();
    expect(card(/Shipping/)).toBeInTheDocument();
    expect(cycle()).toHaveTextContent('No log here could be linked to 1 launched transaction.');
  });

  it('does not miss the log of a job that a fatal error undid', async () => {
    const thrown = 'System.DmlException: no';
    const main = logOf(run('Caller.run()', enqueue('LostJob'), failure(thrown), `FATAL_ERROR|${thrown}`));
    const app = openApp({ main });
    await app.init();
    await app.nearby([], 0, true);
    expect(screen.getByRole('button', { name: 'Cycle: 1' })).toBeInTheDocument();
    expect(screen.getByTitle(/the fatal error undid this launch/)).toHaveTextContent(/LostJob.*did not start/);
  });

  it('does not ask for the log of a batch job, which it cannot link', async () => {
    const app = openApp({ main: logOf(run('Caller.run()', startBatch)) });
    await app.init();
    await app.nearby([], 0, true);
    expect(screen.getByRole('button', { name: 'Cycle: 1' })).toBeInTheDocument();
    expect(screen.getByTitle(/the map does not link batch and scheduled jobs to their logs/)).toHaveTextContent(
      'logs not linked'
    );
  });

  it('marks a job that another transaction could have launched', async () => {
    const launcher = logOf(run('Caller.run()', enqueue('ProvisioningJob')));
    const app = openApp({ main: launcher, other: launcher, job });
    await app.init();
    await app.nearby([logFile('other', -100), logFile('job', 4000)]);
    expect(await screen.findByText('Another transaction could have launched it too.')).toBeInTheDocument();
  });

  it('speaks Portuguese', async () => {
    await openApp({ main }).init(logFile('main'), 'pt-br');
    expect(screen.getByRole('button', { name: 'Cascata' })).toBeInTheDocument();
    expect(screen.getByText('de 50.000')).toBeInTheDocument();
  });
});
