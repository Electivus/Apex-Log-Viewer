import type { Lens, MapCard, MapNode, NodeKind, Step, Transaction } from '@alv/core/executionMap';
import { shareOfUse, usageOf } from './measure';
import { matchesQuery } from './search';
import type { Words } from './words';

const PART_KINDS = ['trigger', 'flow', 'validation', 'workflow', 'apex'] as const;

export function madeOf(card: MapCard, { nodes }: Transaction, { t, plural }: Words): string {
  const counts = new Map<NodeKind, number>();
  for (const { node } of card.parts) {
    if (node !== card.node) {
      const { kind } = nodes[node]!;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  return PART_KINDS.flatMap(kind => (counts.has(kind) ? [plural(t.parts[kind], counts.get(kind)!)] : [])).join(', ');
}

export function visitsText(card: MapCard, node: MapNode, transaction: Transaction, words: Words): string {
  const { map, entries } = words.t;
  if (words.isPlatformEvent(node)) {
    return card.rowsIn > 0 ? words.plural(map.published, card.rowsIn) : '';
  }
  switch (node.kind) {
    case 'entry':
      return entries[transaction.entry];
    case 'object':
      return words.plural(map.written, card.parts.find(part => part.node === card.node)!.calls);
    case 'ip':
      return words.plural(map.runs, card.runs.length);
    default:
      return words.plural(map.calls, card.runs.length);
  }
}

export function matchingName(card: MapCard, transaction: Transaction, words: Words, query: string): string | null {
  const names = [card.node, ...card.parts.map(({ node }) => node)].map(node => words.nameOf(transaction, node));
  return names.find(name => matchesQuery(name, query)) ?? null;
}

export function stepMatches(
  { node, label }: Pick<Step, 'node' | 'label'>,
  transaction: Transaction,
  words: Words,
  query: string
): boolean {
  return matchesQuery(words.nameOf(transaction, node), query) || matchesQuery(label ?? '', query);
}

export function countMatchingSteps(transaction: Transaction, words: Words, query: string): number {
  const matching = transaction.spans.filter(span => stepMatches(span, transaction, words, query));
  return new Set(matching.map(({ node, label }) => JSON.stringify([node, label]))).size;
}

export function describeCard(
  card: MapCard,
  transaction: Transaction,
  account: number,
  lens: Lens,
  words: Words
): string {
  const node = transaction.nodes[card.node]!;
  const own = card.own[lens];
  const inferred = card.inferred[lens];
  const { used } = usageOf(transaction, account, lens);
  return [
    words.nameOf(transaction, card.node),
    words.kind(node),
    `${words.metric(lens, transaction.accounts[account]!)} ${words.amount(lens, own)}`,
    own > 0 && words.shareOfUse(shareOfUse(own, used)),
    inferred > 0 && words.inferred(lens, inferred),
    card.errors.length > 0 && words.errors(card.errors.length),
    visitsText(card, node, transaction, words),
    madeOf(card, transaction, words)
  ]
    .filter(Boolean)
    .join(', ');
}
