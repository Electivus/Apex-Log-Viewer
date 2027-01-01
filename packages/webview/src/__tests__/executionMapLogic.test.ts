import {
  buildMap,
  buildSteps,
  linkTransactions,
  readTransaction,
  type Finding,
  type Step,
  type Transaction
} from '@alv/core/executionMap';
import { matchingName, visitsText } from '../components/execution-map/cardText';
import { visibleRows, type CascadeOptions } from '../components/execution-map/cascade';
import { buildCycle, findInCycle, type ReadLog } from '../components/execution-map/cycle';
import { findingText } from '../components/execution-map/findingText';
import { buildCurve, buildLanes } from '../components/execution-map/lanes';
import { buildLaunches } from '../components/execution-map/launches';
import { callsOf, layoutMap, neighborOf } from '../components/execution-map/mapLayout';
import { accountChoices, toneOf, worstLimit } from '../components/execution-map/measure';
import { noticesOf } from '../components/execution-map/noticeText';
import { splitMatches, wordParts } from '../components/execution-map/search';
import { bestFlow, fitViewport, READABLE_ZOOM, revealBox, zoomAround } from '../components/execution-map/viewport';
import { createWords } from '../components/execution-map/words';
import { executionMapEn } from '../i18n/executionMap';
import { executionMapPtBR } from '../i18n/executionMapPtBR';
import {
  counters,
  enqueue,
  failure,
  futureRun,
  logOf,
  MAX_SIZE_REACHED,
  method,
  orderActivation,
  queries,
  query,
  run,
  transactionOf,
  trigger,
  write,
  type Lines
} from './executionMapTestKit';

const en = createWords('en', executionMapEn);
const pt = createWords('pt-BR', executionMapPtBR);
const order = readTransaction(orderActivation);
const orderMap = buildMap(order, 'entities', 0);

describe('execution map words', () => {
  it('writes numbers in the locale, with the unit of the lens', () => {
    expect(en.amount('rows', 50_000)).toBe('50,000');
    expect(pt.amount('rows', 50_000)).toBe('50.000');
    expect(pt.amount('time', 2_540)).toBe('2,5 s');
    expect(en.amount('cpu', 2_540)).toBe('2,540 ms');
    expect(en.amount('time', 0.004)).toBe('<0.1 ms');
    expect(pt.size(7_674_000)).toBe('7,3 MB');
    expect(en.size(2_048)).toBe('2 KB');
  });

  it('never rounds a use down to nothing', () => {
    expect(en.share(0.001)).toBe('<1%');
    expect(en.share(0)).toBe('0%');
  });

  it('never rounds a use up to the whole limit', () => {
    expect([0.996, 0.29, 2 / 3, 1, 1.01].map(en.share)).toEqual(['99%', '29%', '67%', '100%', '101%']);
  });

  it('names an object that the log only knows by the type of a list', () => {
    const name = (type: string, words: typeof en) =>
      words.nodeName({ kind: 'object', name: type, remote: false }, 'apex');
    expect(['Id', 'SObject', 'Account'].map(type => name(type, en))).toEqual([
      'Object given by Id',
      'Object given as SObject',
      'Account'
    ]);
    expect(['Id', 'SObject'].map(type => name(type, pt))).toEqual(['Objeto dado por Id', 'Objeto dado como SObject']);
  });

  it('translates what a Portuguese reader would misread', () => {
    expect(pt.shortKind({ kind: 'platform', name: 'SLA', remote: false })).toBe('Plataforma');
    expect(pt.t.entries.anonymous).toBe('Apex anônimo');
  });

  it('keeps working with a locale the browser does not know', () => {
    expect(createWords('not_a_locale', executionMapEn).count(3)).toBe('3');
  });

  it('puts words where the log has no name', () => {
    const name = (node: Parameters<typeof en.nodeName>[0], words = en) => words.nodeName(node, 'queueable');
    expect(name({ kind: 'ip', name: null, remote: false })).toBe('Integration Procedure not named in the log');
    expect(name({ kind: 'trigger', name: null, remote: false }, pt)).toBe('Trigger sem nome no log');
    expect(name({ kind: 'entry', name: null, remote: false })).toBe('Queueable not named in the log');
    expect(name({ kind: 'validation', name: 'Account', remote: false }, pt)).toBe('Regras de Account');
  });

  it('says what started a transaction as the log does', () => {
    const entry = (unit: string, ...inside: Lines[]) => {
      const transaction = readTransaction(logOf(run(unit, inside)));
      return `${en.t.entries[transaction.entry]} ${en.title(transaction)}`;
    };
    expect(entry('VF: /apex/OrderPage')).toBe('Visualforce page OrderPage');
    expect(entry('apex://OrderController/ACTION$save')).toBe('Apex OrderController.save');
    expect(entry('Cleanup')).toBe('Async job Cleanup');
    expect(entry('Cleanup', 'METHOD_ENTRY|[1]|01p1|Cleanup.start(Database.BatchableContext)')).toBe('Batch Cleanup');
  });

  it('calls the rules of the platform what Setup calls them, and keeps a name it does not know', () => {
    const platform = (name: string, words = en) =>
      words.nodeName({ kind: 'platform', name, remote: false }, 'queueable');
    expect(platform('DuplicateDetector')).toBe('Duplicate rules');
    expect(platform('DuplicateDetector', pt)).toBe('Regras de duplicidade');
    expect(platform('SLA')).toBe('Entitlement process (SLA)');
    expect(platform('NewPlatformUnit')).toBe('NewPlatformUnit');
  });

  it('names the package a limit belongs to, except for what every account shares', () => {
    expect(en.metric('soql', { name: 'FSL' })).toBe('SOQL of FSL');
    expect(en.metric('cpu', { name: 'FSL' })).toBe('CPU');
    expect(en.metric('soql', { name: null })).toBe('SOQL');
  });
});

describe('execution map cards', () => {
  const visitsOf = (transaction: Transaction, name: string) => {
    const card = buildMap(transaction, 'entities', 0).cards.find(({ node }) => transaction.nodes[node]!.name === name)!;
    return visitsText(card, transaction.nodes[card.node]!, transaction, en);
  };

  it('counts every write of an object, those inside another one too', () => {
    const nested = write('Update', 'Case', 1, trigger('Case', 'AfterUpdate', write('Update', 'Case', 1)));
    expect(visitsOf(transactionOf(nested, write('Insert', 'Case')), 'Case')).toBe('written 3×');
  });

  it('says how many events were published, and nothing in the transaction that receives them', () => {
    expect(visitsOf(transactionOf(write('Insert', 'Sent__e', 2)), 'Sent__e')).toBe('2 published');
    const received = readTransaction(
      logOf(['EXECUTION_STARTED', trigger('Sent__e', 'AfterInsert', query()), 'EXECUTION_FINISHED'])
    );
    expect(buildMap(received, 'entities', 0).cards.map(({ node }) => received.nodes[node]!.name)).toContain('Sent__e');
    expect(visitsOf(received, 'Sent__e')).toBe('');
  });
});

describe('execution map limits', () => {
  it('warns from 60% and alarms from 90% of a limit', () => {
    expect([59, 60, 89, 90].map(used => toneOf({ used, limit: 100 }))).toEqual(['ok', 'warn', 'warn', 'bad']);
    expect(toneOf({ used: 900, limit: null })).toBe('ok');
  });

  it('finds the limit closest to its end in any account', () => {
    const transaction = transactionOf(counters({ soql: 10 }), counters({ dml: 90 }, 'FSL'));
    expect(worstLimit(transaction)).toMatchObject({ metric: 'dml', used: 90, limit: 150, account: { name: 'FSL' } });
    expect(worstLimit(transactionOf())).toBeNull();
  });

  it('offers only the packages that used something, and the chosen one', () => {
    const transaction = transactionOf(counters({}), counters({}, 'Idle'), counters({ soql: 1 }, 'Busy'));
    expect(transaction.accounts.map(({ name }) => name)).toEqual([null, 'Idle', 'Busy']);
    expect(accountChoices(transaction, 0)).toEqual([0, 2]);
    expect(accountChoices(transaction, 1)).toEqual([0, 1, 2]);
  });
});

describe.each(['right', 'down'] as const)('execution map that goes %s', flow => {
  const launches = buildLaunches(order, orderMap, []);
  const layout = layoutMap(orderMap, launches, flow);

  it('puts every card after what calls it, and none over another', () => {
    const side = flow === 'right' ? 'x' : 'y';
    for (const { from, to } of orderMap.edges) {
      expect(layout.boxes.get(to)![side]).toBeGreaterThan(layout.boxes.get(from)![side]);
    }
    const boxes = [...layout.boxes.values()];
    const overlaps = boxes.filter((a, i) =>
      boxes.some(
        (b, j) => i < j && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
      )
    );
    expect(boxes).toHaveLength(orderMap.cards.length + launches.length);
    expect(overlaps).toEqual([]);
  });

  it('draws each arrow from the side of the caller to the side of the called that face each other', () => {
    for (const { edge, points } of layout.edges) {
      const from = layout.boxes.get(edge.from)!;
      const to = layout.boxes.get(edge.to)!;
      expect([points[0], points.at(-1)]).toEqual(
        flow === 'right'
          ? [
              { x: from.x + from.width, y: from.y + from.height / 2 },
              { x: to.x, y: to.y + to.height / 2 }
            ]
          : [
              { x: from.x + from.width / 2, y: from.y + from.height },
              { x: to.x + to.width / 2, y: to.y }
            ]
      );
    }
  });

  it('lays out components that call each other', () => {
    const loop = transactionOf(
      write(
        'Update',
        'A',
        1,
        trigger('A', 'AfterUpdate', write('Update', 'B', 1, trigger('B', 'AfterUpdate', write('Update', 'A'))))
      )
    );
    const { edges } = layoutMap(buildMap(loop, 'entities', 0), [], flow);
    expect(edges.map(({ points }) => points.every(({ x, y }) => Number.isFinite(x + y)))).toEqual([true, true, true]);
  });
});

describe('execution map layout', () => {
  it('says what an arrow stands for', () => {
    const edge = { from: 0, to: 1, rows: 0, total: order.spans[0]!.consumption[0]!.own };
    expect(callsOf({ ...edge, count: 3, operations: ['Insert', 'Update'] })).toBe('Insert, Update 3×');
    expect(callsOf({ ...edge, count: 1, operations: ['Insert'] })).toBe('Insert');
    expect(callsOf({ ...edge, count: 1, operations: [] })).toBe('1×');
  });

  it('moves to the closest card on a side', () => {
    const box = (x: number, y: number) => ({ x, y, width: 10, height: 10 });
    const boxes = new Map<number | string, ReturnType<typeof box>>([
      [0, box(0, 50)],
      [1, box(100, 0)],
      [2, box(100, 60)],
      ['launch', box(200, 50)]
    ]);
    expect(neighborOf(boxes, 0, 'right')).toBe(2);
    expect(neighborOf(boxes, 2, 'up')).toBe(1);
    expect(neighborOf(boxes, 2, 'right')).toBe('launch');
    expect(neighborOf(boxes, 0, 'left')).toBeUndefined();
  });
});

describe('execution map zoom', () => {
  const view = { width: 900, height: 600 };

  it('goes the way that shows the map larger, and to the right when both are the same', () => {
    const sizes = { right: { width: 2000, height: 400 }, down: { width: 700, height: 1000 } };
    const sizeOf = (flow: 'right' | 'down') => sizes[flow];
    expect(bestFlow(sizeOf, view)).toBe('down');
    expect(bestFlow(sizeOf, { width: 1800, height: 300 })).toBe('right');
    expect(bestFlow(sizeOf, { width: 3000, height: 3000 })).toBe('right');
  });

  it('fits and centers a small map without enlarging it', () => {
    expect(fitViewport({ width: 300, height: 200 }, view)).toEqual({ zoom: 1, x: 300, y: 200 });
  });

  it('opens a large map at a readable size, on its entry and without empty space beside it', () => {
    const entry = { x: 0, y: 4000, width: 200, height: 100 };
    const opened = fitViewport({ width: 9000, height: 9000 }, view, entry);
    expect(opened.zoom).toBe(READABLE_ZOOM);
    expect(opened.x).toBeCloseTo(0);
    expect(4050 * opened.zoom + opened.y).toBeCloseTo(view.height / 2);
    expect(fitViewport({ width: 9000, height: 9000 }, view).zoom).toBeLessThan(READABLE_ZOOM);
  });

  it('keeps the point under the pointer while it zooms, up to a limit', () => {
    const before = { zoom: 1, x: 10, y: 20 };
    const after = zoomAround(before, 2, { x: 110, y: 120 });
    expect(after).toEqual({ zoom: 2, x: -90, y: -80 });
    expect(zoomAround(before, 100, { x: 0, y: 0 }).zoom).toBe(2.5);
  });

  it('moves only as far as a hidden card needs', () => {
    const viewport = { zoom: 1, x: 0, y: 0 };
    expect(revealBox(viewport, { x: 100, y: 100, width: 200, height: 100 }, view)).toBe(viewport);
    expect(revealBox(viewport, { x: 900, y: 100, width: 200, height: 100 }, view)).toEqual({ zoom: 1, x: -224, y: 0 });
  });
});

describe('execution map cascade', () => {
  const transaction = transactionOf(
    method('Service.load', method('Selector.read', queries(97)), method('Idle.wait')),
    write('Update', 'Small', 1, trigger('Small', 'AfterUpdate', queries(3))),
    method('Broken.start', method('Thrower.fail', failure('System.X: x')))
  );
  const steps = buildSteps(transaction, 'soql', 0);
  const nameOf = (step: Step) => transaction.nodes[step.node]!.name;
  const rowsWith = (options: Partial<CascadeOptions>) => {
    const { rows, hidden } = visibleRows(steps, {
      used: 100,
      onlySpending: true,
      opened: new Map(),
      matches: null,
      isCode: step => transaction.nodes[step.node]!.kind === 'apex',
      ...options
    });
    return { names: rows.map(({ step }) => nameOf(step)), rows, hidden };
  };

  it('opens where the use or an error is, and folds code that only passes the call along', () => {
    const { names, rows, hidden } = rowsWith({});
    expect(names).toEqual(['Caller.run', 'Caller', 'Selector', 'Small', 'Thrower']);
    expect(rows[2]!.via.map(nameOf)).toEqual(['Service']);
    expect(rows[2]!.indent).toBe(2);
    expect(rows[3]!.expanded).toBe(false);
    expect(hidden).toBe(1);
  });

  it('keeps what the reader opened and closed', () => {
    const small = steps.find(step => nameOf(step) === 'Small')!.firstSpan;
    expect(rowsWith({ opened: new Map([[small, true]]) }).names).toContain('SmallTrigger');
    expect(rowsWith({ opened: new Map([[0, false]]) }).names).toEqual(['Caller.run']);
  });

  it('shows every step without the filter', () => {
    const opened = new Map(steps.map(step => [step.firstSpan, true]));
    const { names, hidden } = rowsWith({ onlySpending: false, opened });
    expect(names).toHaveLength(steps.length);
    expect(hidden).toBe(0);
  });

  it('lists the matches of a search with the path to each', () => {
    const { names, rows } = rowsWith({ matches: step => nameOf(step) === 'Idle' });
    expect(names).toEqual(['Caller.run', 'Caller', 'Service', 'Idle']);
    expect(rows.every(({ expanded }) => expanded === null)).toBe(true);
  });
});

describe('execution map lanes', () => {
  it('places runs and errors on the time of the transaction', () => {
    const transaction = transactionOf(write('Insert', 'Account', 1, query(), failure('System.X: x')));
    const lanes = buildLanes(transaction, buildMap(transaction, 'entities', 0), 'soql');
    const { card, blocks, errors } = lanes[1]!;
    expect(transaction.nodes[card.node]!.name).toBe('Account');
    expect(blocks).toEqual([{ span: card.runs[0]!.span, left: 25, width: 50, value: 1, inferred: 0, milliseconds: 4 }]);
    expect(errors).toEqual([62.5]);
  });

  it('draws the limit only when the use comes near it, and no curve for the clock', () => {
    const used = (soql: number) => buildCurve(transactionOf(counters({ soql })), 0, 'soql')!;
    expect(used(40).limitAt).toBeNull();
    expect(used(60).limitAt).toBeCloseTo(7.4, 1);
    expect(buildCurve(order, 0, 'time')).toBeNull();
  });
});

describe('execution map cycle', () => {
  const read = (logId: string, startedAt: number | null, lines: Lines) =>
    ({
      log: { logId, startedAt, fileName: `${logId}.log`, uri: logId, sizeBytes: 1 },
      transaction: readTransaction(logOf(lines))
    }) satisfies ReadLog;
  const first = read('first', 1000, run('Start.go()', enqueue('Job'), counters({ queue: 1, future: 1 })));
  const job = read('job', 2000, run('Job'));
  const future = read('future', 3500, futureRun('Later.run()'));
  const stranger = read('stranger', 1500, run('Other.run()'));

  it('holds what launched the opened log and all that came from there, and drops the rest', () => {
    const cycle = buildCycle(job, [stranger, future, first], linkTransactions);
    expect(cycle.log.logId).toBe('first');
    expect(cycle.children.map(({ log, offset, launched }) => [log.logId, offset, launched?.matchedBy])).toEqual([
      ['job', 1000, 'name'],
      ['future', 2500, 'time']
    ]);
    expect(findInCycle(cycle, 'future')?.transaction.entry).toBe('future');
    expect(findInCycle(cycle, 'stranger')).toBeUndefined();
  });

  it('shows a log without a time on its own', () => {
    const alone = { ...job, log: { ...job.log, startedAt: null } };
    expect(buildCycle(alone, [first], linkTransactions)).toMatchObject({ log: alone.log, children: [] });
  });

  it('puts the transactions a card launched on the map, with the name of the one that was read', () => {
    const cycle = buildCycle(first, [future], linkTransactions);
    const map = buildMap(first.transaction, 'entities', 0);
    expect(
      buildLaunches(first.transaction, map, cycle.children).map(({ name, launched }) => [name, launched?.log.logId])
    ).toEqual([
      ['Job', undefined],
      ['Later.run', 'future']
    ]);
  });
});

describe('execution map findings', () => {
  const soql = (text: string) => order.nodes.findIndex(({ name }) => name === text);
  const text = (finding: Finding, words = en) => findingText(finding, order, words);

  it('says whose queries repeat and leads to the limits that show them', () => {
    const finding: Finding = {
      severity: 'high',
      kind: 'repeatedQuery',
      node: soql('PricingService'),
      span: 7,
      query: 'SELECT Id FROM Discount__c',
      count: 27,
      valuesVary: true,
      shares: [
        { account: 0, count: 2, used: 86 },
        { account: 1, count: 25, used: 30 }
      ],
      account: 1
    };
    expect(text(finding)).toEqual({
      title: 'PricingService repeats the same query 27 times',
      body: 'They are 2 of the 86 SOQL of the org code and 25 of the 30 SOQL of package FSL. Only the values change.',
      query: 'SELECT Id FROM Discount__c',
      target: { span: 7, lens: 'soql', account: 1 }
    });
    expect(text(finding, pt).body).toBe(
      'São 2 das 86 SOQL do código da org e 25 das 30 SOQL do pacote FSL. Só mudam os valores.'
    );
  });

  it('says what came after an error, and nothing when the log does not say', () => {
    const error = {
      severity: 'high',
      kind: 'error',
      node: soql('Account'),
      span: 0,
      text: 'System.LimitException: x',
      rule: null
    } as const;
    expect(text({ ...error, count: 1, aftermath: 'stopped' })).toMatchObject({
      title: 'LimitException: x',
      body: 'Thrown in Account. The transaction stopped here.'
    });
    expect(text({ ...error, count: 2, aftermath: 'unknown' }).body).toBe('2 times, first in Account.');
    expect(text({ ...error, text: null, count: 1, aftermath: 'unknown' }).title).toBe(
      'A validation rule rejected the record'
    );
  });

  it('does not call the publishing of an event a write', () => {
    const repeated = { severity: 'mid', kind: 'repeatedWrite', writes: 3 } as const;
    const event = { ...repeated, node: soql('Order_Activated__e') };
    expect(text(event)).toMatchObject({
      title: 'Order_Activated__e is published 3 times',
      body: 'A single publish can take a list with all the events.'
    });
    expect(text(event, pt)).toMatchObject({
      title: 'Order_Activated__e é publicado 3 vezes',
      body: 'Uma só publicação aceita uma lista com todos os eventos.'
    });
    expect(text({ ...repeated, node: soql('Account') }).title).toBe('Account is written 3 times');
  });

  it('agrees with the number of queries that have no line, and leads to the account they count toward', () => {
    const unlogged = { severity: 'info', kind: 'unloggedQueries', node: soql('Order_Enrichment'), account: 1 } as const;
    expect(text({ ...unlogged, soql: 2 }).target).toEqual({ node: unlogged.node, account: 1, lens: 'soql' });
    const title = (count: number, words: typeof en) => text({ ...unlogged, soql: count }, words).title;
    expect([title(1, en), title(2, en)]).toEqual([
      '1 SOQL of Order_Enrichment has no line in the log',
      '2 SOQL of Order_Enrichment have no line in the log'
    ]);
    expect([title(1, pt), title(2, pt)]).toEqual([
      '1 SOQL de Order_Enrichment não tem linha no log',
      '2 SOQL de Order_Enrichment não têm linha no log'
    ]);
  });

  it('leads nowhere for a limit that no view measures', () => {
    const limit = { severity: 'mid', kind: 'limit', used: 45, limit: 50 } as const;
    expect(text({ ...limit, account: 0, metric: 'future' })).toMatchObject({
      title: '@future calls: 90% of the limit',
      target: null
    });
    expect(text({ ...limit, account: 1, metric: 'soql' })).toMatchObject({
      title: 'SOQL queries: 90% of the limit of package FSL',
      target: { lens: 'soql', account: 1 }
    });
  });

  it('shows the time lens for a procedure that logs nothing', () => {
    const finding: Finding = {
      severity: 'mid',
      kind: 'silentProcedure',
      node: soql('Order_Enrichment'),
      milliseconds: 900
    };
    expect(text(finding).target).toEqual({ node: soql('Order_Enrichment'), lens: 'time' });
  });
});

describe('execution map notices', () => {
  const noticesIn = (log: string) => noticesOf(readTransaction(log), executionMapEn.notices).map(({ text }) => text);

  it('says what a log cannot show', () => {
    expect(noticesIn(logOf(run('Caller.run()', counters({}))))).toEqual([]);
    expect(noticesIn(logOf(run('Caller.run()', counters({})), 'APEX_CODE,FINEST;SYSTEM,FINE'))).toEqual([]);
    const cut = `${logOf(run('Caller.run()'), 'APEX_CODE,DEBUG;SYSTEM,NONE')}${MAX_SIZE_REACHED}\n`;
    expect(noticesIn(cut)).toEqual([
      'The log is truncated. The totals may be incomplete.',
      expect.stringContaining('APEX_CODE is at DEBUG'),
      expect.stringContaining('SYSTEM is at NONE'),
      expect.stringContaining('no limit counters')
    ]);
  });
});

describe('execution map search', () => {
  it('cuts a text at each match, whatever the case', () => {
    expect(splitMatches('OrderOrderItem', 'order')).toEqual(['', 'Order', '', 'Order', 'Item']);
    expect(splitMatches('Order', '')).toEqual(['Order']);
  });

  it('breaks a name between its words, and keeps the suffix of a custom object whole', () => {
    expect(wordParts('Provisioning_Request__c')).toEqual(['Provisioning_', 'Request__c']);
    expect(wordParts('OrderActivationRest.activate')).toEqual(['Order', 'Activation', 'Rest.', 'activate']);
    expect(wordParts('pricing.example.com')).toEqual(['pricing.', 'example.', 'com']);
    expect(wordParts('SOQLHelper2Test')).toEqual(['SOQLHelper2', 'Test']);
  });

  it('finds a card by what is inside it', () => {
    const card = orderMap.cards.find(({ node }) => order.nodes[node]!.name === 'OrderItem')!;
    expect(matchingName(card, order, en, 'itemhandler')).toBe('OrderItemHandler');
    expect(matchingName(card, order, en, 'asset')).toBeNull();
  });
});
