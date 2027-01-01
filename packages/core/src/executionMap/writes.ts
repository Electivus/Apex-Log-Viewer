import type { Transaction } from './contracts.js';

/**
 * How many times each object was written, by node.
 *
 * A DML line is one write. A write with no line, such as a save in the browser, only shows through the automation it runs, and
 * the triggers of other objects can split that in several visits. Only the same automation in another visit proves another
 * write.
 */
export function countWrites({ nodes, spans }: Transaction): number[] {
  const lines = nodes.map(() => 0);
  const automation = nodes.map(() => new Map<string, number>());
  const unlogged = nodes.map(() => 0);
  for (const { node, label, rowsIn, children } of spans) {
    if (nodes[node]!.kind !== 'object') {
      continue;
    }
    if (label !== null || rowsIn !== null) {
      lines[node]!++;
      continue;
    }
    const ran = new Set(children.map(child => `${spans[child]!.node} ${spans[child]!.label}`));
    unlogged[node] = Math.max(unlogged[node]!, 1);
    for (const key of ran) {
      const visits = (automation[node]!.get(key) ?? 0) + 1;
      automation[node]!.set(key, visits);
      unlogged[node] = Math.max(unlogged[node]!, visits);
    }
  }
  return lines.map((count, node) => count + unlogged[node]!);
}
