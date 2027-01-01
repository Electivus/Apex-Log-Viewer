import { ORG } from './accounts.js';
import {
  METRICS,
  type Detail,
  type Finding,
  type Metric,
  type PerMetric,
  type Severity,
  type Transaction
} from './contracts.js';
import { withoutValues } from './queryValues.js';
import { runsInsideItself } from './tree.js';
import { countWrites } from './writes.js';

type Of<Kind extends Finding['kind']> = Extract<Finding, { kind: Kind }>;

const SEVERITIES: readonly Severity[] = ['high', 'mid', 'info'];

const REPEATED_QUERY = 5;
const VERY_REPEATED_QUERY = 20;
const REPEATED_WRITE = 3;
const SILENT_PROCEDURE_MS = 500;
const CLOSE_TO_LIMIT = 0.6;

export function findFindings(transaction: Transaction): Finding[] {
  const findings = [
    ...errors(transaction),
    ...transaction.details.flatMap((details, node) => repeatedQueries(transaction, node, details)),
    ...components(transaction),
    ...limits(transaction)
  ];
  return findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}

function errors({ errors: all, spans }: Transaction): Of<'error'>[] {
  const lastStart = spans.reduce((last, span) => Math.max(last, span.start), 0);
  const groups = new Map<
    string,
    Omit<Of<'error'>, 'kind' | 'severity' | 'aftermath'> & { lastAt: number; fatal: boolean }
  >();
  for (const { text, rule, span, lastAt, fatal } of all) {
    const { node } = spans[span]!;
    // Two objects can have rules of the same name.
    const key = JSON.stringify([text, rule, text === null ? node : null]);
    const group = groups.get(key) ?? { node, span, text, rule, count: 0, lastAt, fatal: false };
    groups.set(key, { ...group, count: group.count + 1, lastAt, fatal: group.fatal || fatal });
  }
  return Array.from(groups.values(), ({ lastAt, fatal, ...group }) => ({
    kind: 'error',
    severity: 'high',
    ...group,
    aftermath: aftermathOf(fatal, lastStart > lastAt)
  }));
}

/** A caller can catch the fatal error of a trigger, so what runs after one proves nothing of it. */
function aftermathOf(fatal: boolean, ranAfter: boolean): Of<'error'>['aftermath'] {
  if (fatal) {
    return ranAfter ? 'unknown' : 'stopped';
  }
  return ranAfter ? 'continued' : 'unknown';
}

function repeatedQueries({ accounts }: Transaction, node: number, details: readonly Detail[]): Of<'repeatedQuery'>[] {
  const queries = new Map<
    string,
    { query: string | null; span: number; valuesVary: boolean; counts: Map<number, number> }
  >();
  for (const { kind, label, note, count, packaged, uses } of details) {
    if (kind !== 'soql' || note?.kind === 'uncounted') {
      continue;
    }
    const key = withoutValues(label ?? '');
    const known = queries.get(key);
    const query = known ?? { query: label, span: uses[0]!.span, valuesVary: false, counts: new Map([[ORG, 0]]) };
    query.valuesVary = known !== undefined;
    queries.set(key, query);
    const ofPackages = packaged.reduce((sum, share) => sum + share.count, 0);
    for (const share of [{ account: ORG, count: count - ofPackages }, ...packaged]) {
      query.counts.set(share.account, (query.counts.get(share.account) ?? 0) + share.count);
    }
  }
  return [...queries.values()].flatMap(({ query, span, valuesVary, counts }) => {
    const shares = Array.from(counts, ([account, count]) => ({
      account,
      count,
      used: accounts[account]!.limits.soql.used
    })).filter(share => share.count > 0);
    const count = shares.reduce((sum, share) => sum + share.count, 0);
    if (count < REPEATED_QUERY) {
      return [];
    }
    const { account } = shares.reduce((largest, share) => (share.count >= largest.count ? share : largest));
    const severity = count >= VERY_REPEATED_QUERY ? 'high' : 'mid';
    return [{ kind: 'repeatedQuery', severity, node, span, query, count, valuesVary, shares, account }];
  });
}

function components(transaction: Transaction): Finding[] {
  const { nodes, spans, accounts } = transaction;
  const writes = countWrites(transaction);
  const visits = nodes.map((): number[] => []);
  spans.forEach(({ node }, i) => visits[node]!.push(i));
  const isInside = runsInsideItself(
    spans,
    spans.map(({ node }) => (nodes[node]!.kind === 'ip' ? node : null))
  );
  return nodes.flatMap(({ kind }, node): Finding[] => {
    const runs = visits[node]!;
    if (kind === 'object') {
      return writes[node]! >= REPEATED_WRITE
        ? [{ kind: 'repeatedWrite', severity: 'mid', node, writes: writes[node]! }]
        : [];
    }
    if (kind !== 'ip') {
      return [];
    }
    let soql = 0;
    const unlogged = accounts.map((_, account) => ({ account, soql: 0 }));
    let silence = 0;
    for (const i of runs) {
      const { self, waiting, consumption } = spans[i]!;
      silence = Math.max(silence, (self - waiting) / 1e6);
      consumption.forEach(({ inferred, total }, account) => {
        soql += isInside[i] ? 0 : total.soql;
        unlogged[account]!.soql += inferred.soql;
      });
    }
    const findings: Finding[] = [];
    if (runs.length > 1) {
      findings.push({ kind: 'repeatedProcedure', severity: 'mid', node, runs: runs.length, soql });
    }
    const most = unlogged.reduce((largest, share) => (share.soql >= largest.soql ? share : largest));
    if (most.soql !== 0) {
      findings.push({ kind: 'unloggedQueries', severity: 'info', node, ...most });
    }
    if (silence >= SILENT_PROCEDURE_MS) {
      findings.push({ kind: 'silentProcedure', severity: 'mid', node, milliseconds: silence });
    }
    return findings;
  });
}

/** What the error of each limit says. */
const LIMIT_ERRORS: PerMetric<string> = {
  soql: 'Too many SOQL queries',
  rows: 'Too many query rows',
  dml: 'Too many DML statements',
  dmlRows: 'Too many DML rows',
  cpu: 'Apex CPU time limit exceeded',
  callouts: 'Too many callouts',
  future: 'Too many future calls',
  queue: 'Too many queueable jobs'
};

/** A limit that was passed needs a finding only when no error says it: some are checked late, as the one of the CPU. */
function limits({ accounts, errors: all }: Transaction): Of<'limit'>[] {
  const saysIt = (metric: Metric, account: number) =>
    all.some(({ text }) => {
      const at = text?.indexOf(LIMIT_ERRORS[metric]) ?? -1;
      if (text === null || at < 0) {
        return false;
      }
      // The error of a package has its namespace right before, as `System.LimitException: FSL:Too many SOQL queries: 101`.
      const named = accounts.findIndex(({ name }) => name !== null && text.slice(0, at).endsWith(`${name}:`));
      return metric === 'cpu' || Math.max(named, ORG) === account;
    });
  return accounts.flatMap((of, account) =>
    METRICS.filter(metric => account === ORG || metric !== 'cpu').flatMap((metric): Of<'limit'>[] => {
      const { used, limit } = of.limits[metric];
      if (limit === null || limit === 0) {
        return [];
      }
      const isWorthSaying = used > limit ? !saysIt(metric, account) : used / limit >= CLOSE_TO_LIMIT;
      return isWorthSaying ? [{ kind: 'limit', severity: 'mid', account, metric, used, limit }] : [];
    })
  );
}
