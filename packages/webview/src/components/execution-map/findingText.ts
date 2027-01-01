import { LENSES, type Finding, type Lens, type Transaction } from '@alv/core/executionMap';
import { fillTemplate } from '../../utils/customLogs/format';
import type { Words } from './words';

export type FindingTarget = Readonly<{
  /** The component, for one that has a card of its own. */
  node?: number;
  /** The visit, for one that can be part of several cards. */
  span?: number;
  lens?: Lens;
  account?: number;
}>;

export type FindingText = Readonly<{
  title: string;
  body: string;
  query: string | null;
  target: FindingTarget | null;
}>;

const isLens = (metric: string): metric is Lens => (LENSES as readonly string[]).includes(metric);

export function findingText(finding: Finding, transaction: Transaction, words: Words): FindingText {
  const t = words.t.findings;
  const fill = fillTemplate;
  const name = 'node' in finding ? words.nameOf(transaction, finding.node) : '';
  switch (finding.kind) {
    case 'error':
      return {
        title: finding.text?.replace(/^System\./, '') ?? t.ruleRejected,
        body: [
          finding.count === 1
            ? fill(t.thrownIn, { name })
            : fill(t.thrownMany, { name, count: words.whole(finding.count) }),
          finding.aftermath === 'unknown' ? '' : t[finding.aftermath]
        ]
          .filter(Boolean)
          .join(' '),
        query: null,
        target: { span: finding.span }
      };
    case 'repeatedQuery': {
      const shares = finding.shares.map(({ account, count, used }) => {
        const values = { count: words.whole(count), used: words.whole(used) };
        const packageName = transaction.accounts[account]!.name;
        if (packageName !== null) {
          return fill(t.shareOfPackage, { ...values, name: packageName });
        }
        return fill(transaction.accounts.length > 1 ? t.shareOfOrg : t.shareOfTransaction, values);
      });
      return {
        title: fill(t.repeatedQuery, { name, count: words.whole(finding.count) }),
        body: [fill(t.repeatedQueryBody, { shares: shares.join(t.and) }), finding.valuesVary ? t.valuesVary : '']
          .filter(Boolean)
          .join(' '),
        query: finding.query,
        target: { span: finding.span, lens: 'soql', account: finding.account }
      };
    }
    case 'repeatedProcedure':
      return {
        title: fill(t.repeatedProcedure, { name, count: words.whole(finding.runs) }),
        body: fill(t.repeatedProcedureBody, { soql: words.whole(finding.soql) }),
        query: null,
        target: { node: finding.node }
      };
    case 'unloggedQueries':
      return {
        title: words.plural(t.unloggedQueries, finding.soql, { name }),
        body: t.unloggedQueriesBody,
        query: null,
        target: { node: finding.node, account: finding.account, lens: 'soql' }
      };
    case 'silentProcedure':
      return {
        title: fill(t.silentProcedure, { name, time: words.milliseconds(finding.milliseconds) }),
        body: t.silentProcedureBody,
        query: null,
        target: { node: finding.node, lens: 'time' }
      };
    case 'repeatedWrite': {
      const isEvent = words.isPlatformEvent(transaction.nodes[finding.node]!);
      return {
        title: fill(isEvent ? t.repeatedPublish : t.repeatedWrite, { name, count: words.whole(finding.writes) }),
        body: isEvent ? t.repeatedPublishBody : t.repeatedWriteBody,
        query: null,
        target: { node: finding.node }
      };
    }
    case 'limit': {
      const packageName = transaction.accounts[finding.account]!.name;
      const values = {
        metric: words.t.longMetrics[finding.metric],
        percent: words.share(finding.used / finding.limit)
      };
      return {
        title: packageName === null ? fill(t.limit, values) : fill(t.limitOfPackage, { ...values, name: packageName }),
        body: fill(t.limitBody, { used: words.whole(finding.used), limit: words.whole(finding.limit) }),
        query: null,
        target: isLens(finding.metric) ? { lens: finding.metric, account: finding.account } : null
      };
    }
  }
}
