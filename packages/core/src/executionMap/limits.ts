// Ported from apex-log-parser 0.5.0, Copyright (c) 2020 Certinia Inc., BSD-3-Clause: see THIRD_PARTY_NOTICES.md.
import { METRICS, type Metric, type PerMetric, type Usage } from './contracts.js';
import { integer, textFrom } from './line.js';
import type { Log } from './log.js';
import { DEFAULT } from './namespaces.js';
import { collapseSpaces, withoutStrings } from './text.js';

const LABELS: ReadonlyMap<string, Metric> = new Map([
  ['Number of SOQL queries', 'soql'],
  ['SOQL queries', 'soql'],
  ['Number of query rows', 'rows'],
  ['SOQL query rows', 'rows'],
  ['Number of DML statements', 'dml'],
  ['DML statements', 'dml'],
  ['Number of DML rows', 'dmlRows'],
  ['DML rows', 'dmlRows'],
  ['Maximum CPU time', 'cpu'],
  ['CPU time in ms', 'cpu'],
  ['ms CPU time', 'cpu'],
  ['Number of callouts', 'callouts'],
  ['Callouts', 'callouts'],
  ['Number of future calls', 'future'],
  ['Future calls', 'future'],
  ['Number of queueable jobs added to the queue', 'queue'],
  ['Jobs in queue', 'queue']
]);

export function perMetric<T>(value: (metric: Metric) => T): Record<Metric, T> {
  return Object.fromEntries(METRICS.map(metric => [metric, value(metric)])) as Record<Metric, T>;
}

export const MOST_PACKAGES = 50;

export type Limits = PerMetric<Usage>;

const NO_LIMITS: Limits = perMetric(() => ({ used: 0, limit: null }));

function combine(a: Limits, b: Limits, used: (a: number, b: number) => number): Limits {
  return perMetric(metric => {
    const [x, y] = [a[metric], b[metric]];
    const limit = x.limit !== null && y.limit !== null ? Math.max(x.limit, y.limit) : (x.limit ?? y.limit);
    return { used: used(x.used, y.used), limit };
  });
}

/** `3 out of 100` or `3/100`, wherever it first is in `text`. */
function usageIn(text: string): Usage | null {
  const match = /(?<!\d)(\d+)\s*(?:out of|\/)\s*(\d+)/.exec(text);
  const used = match && integer(match[1]!);
  return used === null ? null : { used, limit: integer(match![2]!) };
}

/** More digits can follow the last ones of a text that was cut, so a limit that ends there is not known. */
function withoutCutLimit(usage: Usage, text: string): Usage {
  return /\d$/.test(text) ? { used: usage.used, limit: null } : usage;
}

export type Block = Readonly<{
  limits: Limits;
  isDefault: boolean;
  /** The metrics that the block may name in the part that a cut took. */
  lost: ReadonlySet<Metric>;
}>;

/**
 * Limit block `id`: one `Label: used out of limit` line per metric. A metric it does not name is at 0, or is lost
 * when the block was cut.
 */
export function readBlock(log: Log, id: number): Block {
  const text = log.text(id).replaceAll('******* CLOSE TO LIMIT', ''); // the platform puts it next to a figure
  const limits = { ...NO_LIMITS };
  const lost = new Set(log.row(id).cut ? METRICS : []);
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const colon = line.indexOf(':');
    const metric = LABELS.get(line.slice(0, Math.max(colon, 0)).trim());
    const usage = metric && usageIn(line.slice(colon + 1));
    if (usage) {
      limits[metric] = log.endsCut(id) && i === lines.length - 1 ? withoutCutLimit(usage, line) : usage;
      lost.delete(metric);
    }
  });
  // The block of code in no package. A certified package has limits of its own.
  return { limits, isDefault: text.includes('(default)'), lost };
}

/** The counter a line of a flow states, as `SOQL queries: 3 out of 100` or `1 SOQL queries, total 3 out of 100`. */
export function flowCounter(log: Log, id: number): { metric: Metric; stated: Usage } | null {
  const text = textFrom(log.line(id), 2);
  const name = log.name(id);
  const ofElement = name === 'FLOW_ELEMENT_LIMIT_USAGE' || name === 'FLOW_BULK_ELEMENT_LIMIT_USAGE';
  const split = text.indexOf(ofElement ? ',' : ':');
  if (split < 0) {
    return null;
  }
  const head = text.slice(0, split).trim();
  const metric = LABELS.get(ofElement ? head.replace(/^\d+\s+(?=\S.*$)/, '') : head);
  const usage = metric && usageIn(text.slice(split + 1));
  return usage ? { metric, stated: log.endsCut(id) ? withoutCutLimit(usage, text) : usage } : null;
}

/** What a line uses: 1 of the metric `one` and, when it has any, the rows of that one. */
export type LineUsage = Readonly<{
  one: Metric;
  rows: Readonly<{ metric: Metric; amount: number }> | null;
}>;

export function amountsOf({ one, rows }: LineUsage): [Metric, number][] {
  return rows
    ? [
        [one, 1],
        [rows.metric, rows.amount]
      ]
    : [[one, 1]];
}

export function lineUsage(log: Log, id: number): LineUsage | null {
  const row = log.row(id);
  const rows = row.rows ?? 0;
  const usage = (one: Metric, metric: Metric, amount: number): LineUsage => ({
    one,
    rows: amount === 0 ? null : { metric, amount }
  });
  switch (log.name(id)) {
    case 'SOQL_EXECUTE_BEGIN': {
      const query = collapseSpaces(log.text(id));
      if (row.cut || readsCustomMetadata(query)) {
        return null;
      }
      return usage('soql', 'rows', onlyCounts(query) ? Number(row.rows !== null) : rows);
    }
    case 'DML_BEGIN':
      return usage('dml', 'dmlRows', rows);
    case 'CALLOUT_REQUEST':
      return { one: 'callouts', rows: null };
    default:
      return null;
  }
}

/** Queries on custom metadata do not count toward the limit. A `FROM` inside quotes is only text. */
function readsCustomMetadata(query: string): boolean {
  return /\bFROM (?=\w+__mdt\b)/i.test(withoutStrings(query));
}

/** A `SELECT COUNT()` gives a number, which its line states as rows. It uses one row of the limit whatever the number is. */
export function onlyCounts(query: string): boolean {
  return /^\s*SELECT COUNT\s*\(\s*\)/i.test(query);
}

export type Totals = Readonly<{ last: Limits; peak: Limits }>;

export function totalsOf(blocks: readonly Readonly<{ namespace: string; limits: Limits }>[]): Totals {
  const ofDefault = blocks.filter(block => block.namespace === DEFAULT);
  const latest = new Map<string, Limits>();
  let last = NO_LIMITS;
  let peak = NO_LIMITS;
  for (const { namespace, limits } of ofDefault.length > 0 ? ofDefault : blocks) {
    if (latest.has(namespace) || latest.size < MOST_PACKAGES) {
      latest.set(namespace, limits);
    }
    last = [...latest.values()].reduce((sum, of) => combine(sum, of, (a, b) => a + b), NO_LIMITS);
    peak = combine(peak, last, Math.max);
  }
  return { last, peak };
}
