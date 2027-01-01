/**
 * Whose limits each line of the log counts toward. A certified package has limits of its own, so a transaction keeps an
 * account for the code of the org and one for each package that prints limit blocks of its own.
 *
 * No line says whose it is. The frames around it tell most of the time, and the totals that come after it tell the rest, so
 * every line gets its account before the analysis starts.
 */
import { METRICS, type Metric, type Usage } from './contracts.js';
import { field, fieldText } from './line.js';
import {
  flowCounter,
  lineUsage,
  MOST_PACKAGES,
  readBlock,
  totalsOf,
  type Block,
  type Limits,
  type Totals
} from './limits.js';
import type { Log } from './log.js';
import { DEFAULT } from './namespaces.js';
import { shareOut, type AccountTotals, type Payer, type Spending } from './sharing.js';

export const ORG = 0;

export class Accounts {
  readonly packages: readonly string[];
  readonly #log: Log;
  readonly #blocks = new Map<number, Block>();
  readonly #ofNamespace: ReadonlyMap<string, number>;
  readonly #ofLines: ReadonlyMap<number, number> = new Map();
  readonly #payers: readonly Payer[] = [];

  constructor(log: Log) {
    this.#log = log;
    const packages = new Set<string>();
    for (let id = 1; id <= log.eventCount; id++) {
      if (log.name(id) === 'LIMIT_USAGE_FOR_NS') {
        const block = readBlock(log, id);
        this.#blocks.set(id, block);
        const { namespace } = log.row(id);
        if (!block.isDefault && namespace !== DEFAULT && packages.size < MOST_PACKAGES) {
          packages.add(namespace);
        }
      }
    }
    this.packages = [...packages];
    this.#ofNamespace = new Map(this.packages.map((name, at) => [name, at + 1]));
    if (packages.size > 0) {
      const { spendings, payers } = this.#spendings();
      this.#payers = payers;
      this.#ofLines = shareOut(spendings, this.#totals());
    }
  }

  ofLine(id: number): number {
    return this.#ofLines.get(id) ?? ORG;
  }

  ofFrame(id: number): number {
    return this.#payers[id]?.account ?? ORG;
  }

  /** The account of the code in a namespace. A package that the log states no limits for uses the ones of the org. */
  ofNamespace(namespace: string): number {
    return this.#ofNamespace.get(namespace) ?? ORG;
  }

  block(id: number): { account: number; stated: [Metric, Usage][] } | null {
    const { limits, isDefault, lost } = this.#blocks.get(id)!;
    const account = isDefault ? ORG : this.ofNamespace(this.#log.row(id).namespace);
    const stated = METRICS.flatMap((metric): [Metric, Usage][] => (lost.has(metric) ? [] : [[metric, limits[metric]]]));
    return isDefault || account !== ORG ? { account, stated } : null;
  }

  blockTotals(): Totals[] {
    const ofEach = Array.from({ length: this.packages.length + 1 }, (): { namespace: string; limits: Limits }[] => []);
    for (const [id, { limits }] of this.#blocks) {
      const { namespace } = this.#log.row(id);
      ofEach[this.ofNamespace(namespace)]!.push({ namespace, limits });
    }
    return ofEach.map(totalsOf);
  }

  #spendings(): { spendings: Spending[]; payers: Payer[] } {
    const log = this.#log;
    const spendings: Spending[] = [];
    const payers: Payer[] = [{ certainty: 'presumed', account: ORG }];
    for (let id = 1; id <= log.eventCount; id++) {
      const { parent } = log.row(id);
      const caller = payers[parent]!;
      const usage = lineUsage(log, id);
      if (usage) {
        spendings.push({ id, payer: caller, ...usage, heldBy: null });
      }
      if (
        log.name(id) === 'ENTERING_MANAGED_PKG' &&
        caller.certainty === 'known' &&
        this.ofNamespace(enteredPackage(log, id)) !== caller.account
      ) {
        // The log does not say when the execution leaves the package.
        payers[parent] = { certainty: 'presumed', account: caller.account };
      }
      payers.push(this.#payerIn(id, payers[parent]!));
    }
    return { spendings, payers };
  }

  #payerIn(id: number, caller: Payer): Payer {
    const line = this.#log.line(id);
    const name = this.#log.name(id);
    if (name === 'DML_BEGIN') {
      return { certainty: 'hidden', account: ORG };
    }
    if (name === 'METHOD_ENTRY' || name === 'CONSTRUCTOR_ENTRY') {
      if (!field(line, 3)) {
        return caller;
      }
      // The package a class says it is in. The namespace of the log is not enough: it can be the one of the caller.
      const signature = fieldText(line, name === 'METHOD_ENTRY' ? 4 : 5);
      const dot = signature.indexOf('.');
      return { certainty: 'known', account: dot < 0 ? ORG : this.ofNamespace(signature.slice(0, dot)) };
    }
    if (name === 'CODE_UNIT_STARTED') {
      // At the levels that log no methods, the unit is all there is.
      const account = this.ofNamespace(this.#log.row(id).namespace);
      return account === ORG && !/^01[pq]/.test(fieldText(line, 3)) ? caller : { certainty: 'presumed', account };
    }
    return caller;
  }

  #totals(): AccountTotals[] {
    const log = this.#log;
    const totals = Array.from({ length: this.packages.length + 1 }, (): AccountTotals => new Map());
    const last = totals.map(() => new Map<Metric, number>());
    const state = (account: number, metric: Metric, id: number, used: number) => {
      const before = last[account]!.get(metric) ?? 0;
      last[account]!.set(metric, used);
      const restarted = used < before; // a new execution context
      const total = { id, left: restarted ? used : used - before, restarted };
      const known = totals[account]!.get(metric);
      if (known) {
        known.push(total);
      } else {
        totals[account]!.set(metric, [total]);
      }
    };
    for (let id = 1; id <= log.eventCount; id++) {
      switch (log.name(id)) {
        case 'LIMIT_USAGE_FOR_NS': {
          const block = this.block(id);
          if (block) {
            block.stated.forEach(([metric, { used }]) => state(block.account, metric, id, used));
          }
          break;
        }
        case 'FLOW_START_INTERVIEW_LIMIT_USAGE':
        case 'FLOW_INTERVIEW_FINISHED_LIMIT_USAGE':
        case 'FLOW_ELEMENT_LIMIT_USAGE':
        case 'FLOW_BULK_ELEMENT_LIMIT_USAGE': {
          const counter = flowCounter(log, id);
          if (counter) {
            state(ORG, counter.metric, id, counter.stated.used);
          }
        }
      }
    }
    return totals;
  }
}

export function enteredPackage(log: Log, id: number): string {
  return log.text(id) || log.row(id).namespace;
}
