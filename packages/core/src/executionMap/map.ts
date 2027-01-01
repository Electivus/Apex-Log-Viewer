import { addTo, noAmounts, type Sum } from './amounts.js';
import type { ExecutionMap, MapLevel, NodeKind, Transaction } from './contracts.js';
import { runsInsideItself } from './tree.js';
import { countWrites } from './writes.js';

type DraftPart = { node: number; own: Sum; inferred: Sum; calls: number; errors: number };
type DraftRun = { span: number; own: Sum; inferred: Sum };
type DraftEdge = { from: number; to: number; count: number; rows: number; operations: Set<string>; total: Sum };
type DraftCard = {
  node: number;
  own: Sum;
  inferred: Sum;
  rowsIn: number;
  parts: Map<number, DraftPart>;
  errors: number[];
  runs: DraftRun[];
};

const CALLERS_OF_A_SHARED_CLASS = 4;

const ALWAYS_CARDS: ReadonlySet<NodeKind> = new Set(['object', 'ip', 'callout', 'package']);

export function buildMap(transaction: Transaction, level: MapLevel, account: number): ExecutionMap {
  const { spans, nodes } = transaction;
  const hasCard = nodesWithCard(transaction, level);
  const cards = new Map<number, DraftCard>();
  const cardOf: number[] = [];
  const runOf: DraftRun[] = [];
  const edges = new Map<string, DraftEdge>();
  const edgeOf: (DraftEdge | null)[] = [];

  spans.forEach((span, i) => {
    const used = span.consumption[account]!;
    const caller = span.parent === null ? null : cardOf[span.parent]!;
    const at = caller === null || hasCard.has(span.node) ? span.node : caller;
    const card = cards.get(at) ?? newCard(at);
    cards.set(at, card);
    cardOf.push(at);
    let run = caller === at ? runOf[span.parent!]! : null;
    if (!run) {
      run = { span: i, own: noAmounts(), inferred: noAmounts() };
      card.runs.push(run);
    }
    runOf.push(run);
    const rowsIn = span.rowsIn ?? 0;
    card.rowsIn += rowsIn;
    addTo(run.own, used.own);
    addTo(run.inferred, used.inferred);
    addTo(card.own, used.own);
    addTo(card.inferred, used.inferred);
    const part = partOf(card, span.node);
    part.calls++;
    addTo(part.own, used.own);
    addTo(part.inferred, used.inferred);
    if (caller === null || caller === at) {
      edgeOf.push(null);
      return;
    }
    const key = `${caller}>${at}`;
    const edge = edges.get(key) ?? {
      from: caller,
      to: at,
      count: 0,
      rows: 0,
      operations: new Set(),
      total: noAmounts()
    };
    edges.set(key, edge);
    edgeOf.push(edge);
    edge.count++;
    edge.rows += rowsIn;
    if (span.label !== null && nodes[span.node]!.kind === 'object') {
      edge.operations.add(span.label);
    }
  });

  const edgeIds = new Map([...edges.values()].map((edge, id) => [edge, id]));
  const isInside = runsInsideItself(
    spans,
    edgeOf.map(edge => edge && edgeIds.get(edge)!)
  );
  edgeOf.forEach((edge, i) => {
    if (edge && !isInside[i]) {
      addTo(edge.total, spans[i]!.consumption[account]!.total);
    }
  });
  transaction.errors.forEach((error, i) => {
    const card = cards.get(cardOf[error.span]!)!;
    card.errors.push(i);
    partOf(card, spans[error.span]!.node).errors++;
  });
  const writes = countWrites(transaction);
  return {
    cards: Array.from(cards.values(), card => ({
      ...card,
      writes: writes[card.node]!,
      parts: [...card.parts.values()]
    })),
    edges: Array.from(edges.values(), edge => ({ ...edge, operations: [...edge.operations] })),
    cardOf
  };
}

function newCard(node: number): DraftCard {
  return { node, own: noAmounts(), inferred: noAmounts(), rowsIn: 0, parts: new Map(), errors: [], runs: [] };
}

function partOf({ parts }: DraftCard, node: number): DraftPart {
  let part = parts.get(node);
  if (!part) {
    part = { node, own: noAmounts(), inferred: noAmounts(), calls: 0, errors: 0 };
    parts.set(node, part);
  }
  return part;
}

/** A component that opens a card in one of its visits has all of them there. */
function nodesWithCard({ spans, nodes }: Transaction, level: MapLevel): ReadonlySet<number> {
  const callers = nodes.map(() => new Set<number>());
  for (const { node, parent } of spans) {
    if (parent !== null) {
      callers[node]!.add(spans[parent]!.node);
    }
  }
  const isShared = nodes.map(({ kind }, node) => kind === 'apex' && callers[node]!.size >= CALLERS_OF_A_SHARED_CLASS);
  const kinds: NodeKind[] = [];
  const opens = (id: number, callerKind: NodeKind, isCalledByEntry: boolean): boolean => {
    const node = nodes[id]!;
    if (ALWAYS_CARDS.has(node.kind)) {
      return true;
    }
    if (level === 'entities') {
      return false;
    }
    return node.kind === 'flow'
      ? callerKind !== 'object'
      : node.kind === 'apex' && !isShared[id] && callerKind !== 'trigger' && !node.remote && !isCalledByEntry;
  };
  const found = new Set<number>();
  for (const { node, parent } of spans) {
    const { kind } = nodes[node]!;
    const callerKind = parent === null ? null : kinds[parent]!;
    kinds.push(callerKind !== null && isShared[node] ? callerKind : kind);
    if (callerKind === null || opens(node, callerKind, parent === 0)) {
      found.add(node);
    }
  }
  return found;
}
