/**
 * What each account used. `own` holds what the log states line by line. `inferred` holds what only shows up as a jump between
 * two totals: the work of flows, integration procedures and packages, which log no SOQL or DML lines.
 */
import { ORG, type Accounts } from './accounts.js';
import type { Components, DraftDetail } from './components.js';
import { spentOf } from './components.js';
import {
  METRICS,
  type Dispatch,
  type DispatchKind,
  type Metric,
  type PerMetric,
  type Reconciliation,
  type Usage
} from './contracts.js';
import { amountsOf, perMetric, type Limits, type LineUsage, type Totals } from './limits.js';
import type { Log } from './log.js';
import { OpaqueSpans } from './opaqueSpans.js';
import { calls } from './recognize.js';

type Counter = {
  last: number;
  pending: number;
  checkedAt: number;
  limit: number | null;
  over: number;
  track: [number, number][];
};

/** `event`: where the log shows the launch. */
export type DraftDispatch = Omit<Dispatch, 'takenBack'> & Readonly<{ event: number }>;

type Usages = {
  counters: Record<Metric, Counter>;
  subquerySpan: number | null;
};

/** The calls and jobs a transaction can launch of one kind. Only a damaged log states more, and it can be more than fit in memory. */
const MOST_LAUNCHES = 50;
const MOST_DISPATCHES = 10_000;

export class Ledger {
  readonly opaque = new OpaqueSpans();
  readonly dispatches: DraftDispatch[] = [];
  readonly #usages: Usages[];
  #cpuShare = new Map<number, number>();

  constructor(
    readonly log: Log,
    readonly accounts: Accounts,
    readonly components: Components
  ) {
    this.#usages = Array.from({ length: accounts.packages.length + 1 }, () => ({
      counters: perMetric(() => ({ last: 0, pending: 0, checkedAt: 0, limit: null, over: 0, track: [] })),
      subquerySpan: null
    }));
  }

  ran(span: number, time: number): void {
    this.#cpuShare.set(span, (this.#cpuShare.get(span) ?? 0) + time);
  }

  consume(id: number, span: number, clock: number, detail: DraftDetail | null, usage: LineUsage | null): void {
    const account = this.accounts.ofLine(id);
    if (detail && account !== ORG) {
      detail.packaged.set(account, (detail.packaged.get(account) ?? 0) + 1);
    }
    for (const [metric, amount] of usage ? amountsOf(usage) : []) {
      spentOf(this.components.spans[span]!, account).own[metric] += amount;
      const counter = this.#usages[account]!.counters[metric];
      counter.pending += amount;
      counter.track.push([clock, counter.last + counter.pending]);
    }
  }

  /** Query `id`, which `span` ran, has a subquery. Its rows count toward the limit and are not in the line that ends the query. */
  ranSubquery(id: number, span: number): void {
    this.#usages[this.accounts.ofLine(id)]!.subquerySpan = span;
  }

  checkpoint(account: number, metric: Metric, stated: Usage, id: number, span: number, clock: number): void {
    if (metric === 'cpu' && account !== ORG) {
      return; // one limit for the whole transaction, which the block of the org states
    }
    const usages = this.#usages[account]!;
    const counter = usages.counters[metric];
    counter.limit = stated.limit || counter.limit;
    // A new execution context restarted the counters. The log does not say on which side of it the pending lines ran: the new
    // total takes the ones that fit in it, and the others belong to the context before.
    const restarted = stated.used < counter.last;
    const delta = stated.used - (restarted ? 0 : counter.last);
    if (metric === 'cpu') {
      this.#shareCpu(delta, span);
    } else {
      const missing = delta - counter.pending;
      if (missing > 0) {
        this.#infer(metric, missing, counter.checkedAt, id, span, account);
      } else if (missing < 0 && !restarted) {
        counter.over -= missing;
      }
    }
    if (metric === 'rows') {
      usages.subquerySpan = null;
    }
    if (delta !== 0 || counter.pending !== 0) {
      counter.track.push([clock, stated.used]);
    }
    counter.last = stated.used;
    counter.pending = 0;
    counter.checkedAt = id;
  }

  #shareCpu(delta: number, span: number): void {
    const share = this.#cpuShare;
    this.#cpuShare = new Map();
    if (delta <= 0) {
      return;
    }
    let total = 0;
    for (const time of share.values()) {
      total += time;
    }
    const charge = (to: number, amount: number) => {
      spentOf(this.components.spans[to]!, ORG).inferred.cpu += amount;
    };
    if (total > 0) {
      share.forEach((time, ran) => charge(ran, (delta * time) / total));
    } else {
      charge(span, delta);
    }
  }

  /**
   * Gives consumption that no line states to the deepest opaque span of the account that ran since its last total.
   *
   * Each interview of a flow states the totals before it runs. What the first one reveals was used before the flow, so when
   * nothing opaque ran it goes up to who called the flow. What a later one reveals was used since the flow started, even in a
   * log that lost the totals of the first.
   */
  #infer(metric: Metric, missing: number, checkedAt: number, id: number, span: number, account: number): void {
    const { spans } = this.components;
    let target: number | null = null;
    if (metric !== 'future' && metric !== 'queue') {
      let isFirst = false;
      let since = checkedAt;
      const flow = this.log.name(id) === 'FLOW_START_INTERVIEW_LIMIT_USAGE' ? this.opaque.openedBy(span) : null;
      if (flow !== null) {
        if (this.log.ranInterviewBefore(flow, id)) {
          since = Math.max(checkedAt, flow);
        } else {
          isFirst = flow > checkedAt;
        }
      }
      target = metric === 'rows' ? this.#usages[account]!.subquerySpan : null;
      target ??= this.opaque.deepest(account, since, isFirst ? span : null);
      if (isFirst) {
        // Only the org has counters of flows, so the payer is one of the org.
        target ??= spans[spans[span]!.parent!]!.nearestOrgCaller;
      }
    }
    spentOf(spans[target ?? span]!, account).inferred[metric] += missing;
    if (metric === 'future') {
      this.#launch('future', missing, id, span, account);
    } else if (metric === 'queue') {
      this.#launch('queueable', missing - this.#jobsInLines(checkedAt, id, account), id, span, account);
    }
  }

  #launch(kind: DispatchKind, count: number, event: number, span: number, account: number): void {
    const at = this.components.spans[span]!.end;
    const room = Math.min(count, MOST_LAUNCHES, MOST_DISPATCHES - this.dispatches.length);
    for (let n = 0; n < room; n++) {
      this.dispatches.push({ kind, name: null, account, span, at, event });
    }
  }

  /** How many jobs the lines between two totals put in the queue for the account. A log below `SYSTEM,FINE` has no such lines. */
  #jobsInLines(from: number, to: number, account: number): number {
    let jobs = 0;
    for (let id = from + 1; id < to; id++) {
      const isJob = this.log.name(id) === 'SYSTEM_METHOD_ENTRY' && calls(this.log.text(id), 'System.enqueueJob');
      if (isJob && this.accounts.ofFrame(id) === account) {
        jobs++;
      }
    }
    return jobs;
  }

  close(account: number, { last, peak }: Totals): AccountUse {
    const { counters } = this.#usages[account]!;
    const logged = perMetric(() => 0);
    const inferred = perMetric(() => 0);
    for (const { spent } of this.components.spans) {
      const used = spent.get(account);
      if (used) {
        for (const metric of METRICS) {
          logged[metric] += used.own[metric];
          inferred[metric] += used.inferred[metric];
        }
      }
    }
    // Async transactions print no closing block, so add what the log itemises after the last total.
    const stated = perMetric(metric => counters[metric].last + counters[metric].pending);
    return {
      limits: perMetric(metric => ({
        used: Math.max(stated[metric], peak[metric].used),
        limit: last[metric].limit ?? counters[metric].limit
      })),
      track: perMetric(metric => counters[metric].track),
      reconciliation: perMetric(metric => ({
        logged: logged[metric],
        inferred: inferred[metric],
        over: counters[metric].over,
        stated: stated[metric]
      }))
    };
  }
}

export type AccountUse = Readonly<{
  limits: Limits;
  track: PerMetric<readonly (readonly [number, number])[]>;
  reconciliation: PerMetric<Reconciliation>;
}>;
