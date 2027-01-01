import { ORG } from './accounts.js';
import { addTo, type Sum } from './amounts.js';
import type { Analysis } from './analyze.js';
import { spentOf, type DraftDetail, type DraftSpan } from './components.js';
import {
  METRICS,
  type Account,
  type Consumption,
  type Detail,
  type Failure,
  type PerMetric,
  type Span,
  type Transaction
} from './contracts.js';
import { beforeMaxSizeMarker, withoutReturn } from './line.js';
import type { Log } from './log.js';

export function toTransaction(log: Log, analysis: Analysis): Transaction {
  const { nodes, details } = analysis.components;
  const { spans, movedTo } = foldConstructors(analysis);
  const whole = log.row(0);
  const moved = <T extends { span: number }>(of: T): T => ({ ...of, span: movedTo[of.span]! });
  const children = spans.map((): number[] => []);
  spans.forEach((span, i) => {
    if (span.parent !== null) {
      children[span.parent]!.push(i);
    }
  });
  const consumption = consumptionOf(spans, analysis.accounts.length);
  return {
    title: analysis.title,
    entry: analysis.entry,
    receivedEvent: analysis.receivedEvent,
    events: log.eventCount,
    start: log.startClockMs ?? 0,
    duration: (whole.endNs - whole.startNs) / 1e6,
    truncated: log.truncated,
    levels: readLevels(log.source),
    userId: analysis.userId,
    nodes,
    spans: spans.map(({ spent: _spent, nearestOrgCaller: _nearestOrgCaller, ...span }, i): Span => ({
      ...span,
      children: children[i]!,
      consumption: consumption[i]!
    })),
    details: details.map(of => of.map(detail => toDetail(detail, movedTo))),
    errors: analysis.errors.map((error): Failure => moved(error)),
    dispatches: analysis.dispatches.map(moved),
    accounts: toAccounts(analysis)
  };
}

function toDetail({ useOf: _useOf, last: _last, ...detail }: DraftDetail, movedTo: readonly number[]): Detail {
  const packaged = (counts: ReadonlyMap<number, number>) =>
    Array.from(counts, ([account, count]) => ({ account, count }));
  return {
    ...detail,
    packaged: packaged(detail.packaged),
    uses: detail.uses.map(({ place: _place, ...use }) => ({
      ...use,
      span: movedTo[use.span]!,
      packaged: packaged(use.packaged)
    }))
  };
}

/** CPU has one limit for the whole transaction, so every account shows the one of the org. */
function toAccounts({ accounts, packages }: Analysis): [Account, ...Account[]] {
  const org = accounts[ORG]!;
  return [
    { name: null, ...org },
    ...packages.map((name, at): Account => {
      const { limits, track, reconciliation } = accounts[at + 1]!;
      return {
        name,
        limits: { ...limits, cpu: org.limits.cpu },
        track: { ...track, cpu: org.track.cpu },
        reconciliation: { ...reconciliation, cpu: org.reconciliation.cpu }
      };
    })
  ];
}

/** The levels in `68.0 APEX_CODE,FINEST;APEX_PROFILING,NONE`. A cut can leave half of the last one. */
function readLevels(source: string): Record<string, string> {
  const end = source.indexOf('\n');
  const line = withoutReturn(source.slice(0, end < 0 ? undefined : end));
  const levels = /^\d+\.\d+\s([^\s].*)$/.exec(beforeMaxSizeMarker(line) ?? line)?.[1]?.split(';') ?? [];
  const isWhole = end >= 0 && beforeMaxSizeMarker(line) === null;
  return Object.fromEntries(
    (isWhole ? levels : levels.slice(0, -1)).flatMap(level => {
      const [, category, name] = /^([A-Z_]+),([A-Z]+)$/.exec(level) ?? [];
      return category && name ? [[category, name]] : [];
    })
  );
}

function foldConstructors({ components, errors, dispatches }: Analysis): { spans: DraftSpan[]; movedTo: number[] } {
  const busy = new Set([...errors, ...dispatches].map(({ span }) => span));
  components.spans.forEach(({ parent }) => parent !== null && busy.add(parent));
  const spans: DraftSpan[] = [];
  const movedTo: number[] = [];
  components.spans.forEach((span, i) => {
    const parent = span.parent === null ? null : movedTo[span.parent]!;
    if (parent !== null && span.isConstructor && !busy.has(i) && usedNothing(span)) {
      spans[parent]!.self += span.self;
      spans[parent]!.waiting += span.waiting;
      spentOf(spans[parent]!, ORG).inferred.cpu += span.spent.get(ORG)?.inferred.cpu ?? 0;
      movedTo.push(parent);
    } else {
      movedTo.push(spans.push({ ...span, parent }) - 1);
    }
  });
  return { spans, movedTo };
}

function usedNothing({ spent }: DraftSpan): boolean {
  return [...spent.values()].every(({ own, inferred }) =>
    METRICS.every(metric => own[metric] === 0 && (metric === 'cpu' || inferred[metric] === 0))
  );
}

function consumptionOf(spans: readonly DraftSpan[], accounts: number): Consumption[][] {
  const everywhere = spans.map(() => true);
  const consumption = consumptionIn(spans, ORG, everywhere, []).map(of => [of]);
  if (accounts > 1) {
    const idle = consumptionIn(spans, null, everywhere, []);
    for (let account = 1; account < accounts; account++) {
      consumptionIn(spans, account, reachOf(spans, account), idle).forEach((of, i) => consumption[i]!.push(of));
    }
  }
  return consumption;
}

function reachOf(spans: readonly DraftSpan[], account: number): boolean[] {
  const reaches = spans.map(({ spent }) => spent.has(account));
  for (let i = spans.length - 1; i > 0; i--) {
    reaches[spans[i]!.parent!] ||= reaches[i]!;
  }
  return reaches;
}

function consumptionIn(
  spans: readonly DraftSpan[],
  account: number | null,
  reaches: readonly boolean[],
  idle: readonly Consumption[]
): Consumption[] {
  const totals: Sum[] = [];
  const consumption = spans.map((span, i): Consumption => {
    if (!reaches[i]) {
      return idle[i]!;
    }
    const spent = account === null ? undefined : span.spent.get(account);
    const ofCpu = span.spent.get(ORG);
    const inferred = amountsOf(spent?.inferred, ofCpu?.inferred.cpu, 0);
    const own = amountsOf(spent?.own, ofCpu?.own.cpu, span.self / 1e6);
    addTo(own, inferred);
    totals[i] = { ...own };
    return { own, inferred, total: totals[i]! };
  });
  for (let i = spans.length - 1; i > 0; i--) {
    const total = totals[spans[i]!.parent!];
    if (total) {
      addTo(total, consumption[i]!.total);
    }
  }
  return consumption;
}

function amountsOf(used: PerMetric<number> | undefined, cpu = 0, time: number): Sum {
  return {
    soql: used?.soql ?? 0,
    rows: used?.rows ?? 0,
    dml: used?.dml ?? 0,
    dmlRows: used?.dmlRows ?? 0,
    cpu,
    callouts: used?.callouts ?? 0,
    time
  };
}
