import type { EntryKind, Failure, Lens, MapNode, Metric, Transaction } from '@alv/core/executionMap';
import type { ExecutionMapMessages, Plural } from '../../i18n/executionMap';
import { fillTemplate } from '../../utils/customLogs/format';

export type Words = ReturnType<typeof createWords>;

function numberFormats(locale: string) {
  const build = (tag: string | undefined) => ({
    whole: new Intl.NumberFormat(tag, { maximumFractionDigits: 0 }),
    tenth: new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }),
    percent: new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 0 })
  });
  try {
    return build(locale || undefined);
  } catch {
    return build(undefined);
  }
}

const MEGABYTE = 1024 * 1024;

const isPlatformEvent = (node: MapNode) => node.kind === 'object' && /__e$/i.test(node.name ?? '');

export function createWords(locale: string, t: ExecutionMapMessages) {
  const { whole, tenth, percent } = numberFormats(locale);

  const count = (value: number) => (value < 10 ? tenth : whole).format(value);
  const milliseconds = (value: number) => {
    if (value >= 1000) {
      return `${tenth.format(value / 1000)} s`;
    }
    return value > 0 && value < 0.1 ? `<${tenth.format(0.1)} ms` : `${count(value)} ms`;
  };
  const amount = (lens: Lens | Metric, value: number) => {
    if (lens === 'time') {
      return milliseconds(value);
    }
    return lens === 'cpu' ? `${count(value)} ms` : count(value);
  };
  const share = (ratio: number) => {
    if (ratio > 0 && ratio < 0.01) {
      return `<${percent.format(0.01)}`;
    }
    return percent.format(ratio < 1 ? Math.min(ratio, 0.99) : ratio);
  };
  const plural = (text: Plural, value: number, values: Record<string, string> = {}) =>
    fillTemplate(value === 1 ? text.one : text.other, { count: whole.format(value), ...values });

  const kind = (node: MapNode) => t.kinds[isPlatformEvent(node) ? 'platformEvent' : node.kind];
  const shortKind = (node: MapNode) => t.shortKinds[isPlatformEvent(node) ? 'platformEvent' : node.kind];
  const unnamed = (what: string) => fillTemplate(t.unnamed, { kind: what });
  const nodeName = (node: MapNode, entry: EntryKind) => {
    if (node.name === null) {
      return unnamed(node.kind === 'entry' ? t.entries[entry] : t.kinds[node.kind]);
    }
    if (node.kind === 'object' && (node.name === 'Id' || node.name === 'SObject')) {
      return t.untypedObjects[node.name];
    }
    if (node.kind === 'validation') {
      return fillTemplate(t.rulesOf, { name: node.name });
    }
    if (node.kind === 'platform') {
      const { name } = node;
      return name === 'DuplicateDetector' || name === 'SLA' ? t.platformUnits[name] : name;
    }
    return node.kind === 'workflow' ? fillTemplate(t.workflowOf, { name: node.name }) : node.name;
  };
  const metric = (lens: Lens | Metric, account: { name: string | null }) =>
    account.name === null || lens === 'cpu' || lens === 'time'
      ? t.metrics[lens]
      : fillTemplate(t.metricOfPackage, { metric: t.metrics[lens], name: account.name });

  return {
    t,
    count,
    whole: (value: number) => whole.format(value),
    milliseconds,
    size: (bytes: number) =>
      bytes < MEGABYTE ? `${tenth.format(bytes / 1024)} KB` : `${tenth.format(bytes / MEGABYTE)} MB`,
    amount,
    share,
    plural,
    kind,
    shortKind,
    isPlatformEvent,
    nodeName,
    nameOf: (transaction: Transaction, node: number) => nodeName(transaction.nodes[node]!, transaction.entry),
    title: (transaction: Transaction) => transaction.title ?? unnamed(t.entries[transaction.entry]),
    metric,
    shareOfUse: (ratio: number) => fillTemplate(t.map.shareOfUse, { percent: share(ratio) }),
    inferred: (lens: Lens, value: number) => fillTemplate(t.map.inferred, { value: amount(lens, value) }),
    errors: (value: number) => plural(t.errors, value),
    errorText: ({ text, rule }: Pick<Failure, 'text' | 'rule'>) =>
      text ?? (rule === null ? t.findings.ruleRejected : fillTemplate(t.findings.namedRuleRejected, { rule }))
  };
}
