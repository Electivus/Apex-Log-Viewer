import type { Lens, Span, Step, Transaction } from './contracts.js';

type DraftStep = { -readonly [Key in keyof Step]: Step[Key] };

type Siblings = Readonly<{ spans: readonly number[]; parent: number | null }>;

export function buildSteps({ spans, errors }: Transaction, lens: Lens, account: number): Step[] {
  const errorsAt = new Map<number, number[]>();
  errors.forEach(({ span }, i) => {
    const known = errorsAt.get(span);
    if (known) {
      known.push(i);
    } else {
      errorsAt.set(span, [i]);
    }
  });
  const steps: DraftStep[] = [];
  const parents: (number | null)[] = [];
  let from = 0;
  const waiting: Siblings[] = [{ spans: [0], parent: null }];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { spans: merged, parent } = next;
    const first = spans[merged[0]!]!;
    const sum = (of: 'own' | 'inferred' | 'total') =>
      merged.reduce((total, i) => total + spans[i]!.consumption[account]![of][lens], 0);
    const errorsHere = merged.flatMap(i => errorsAt.get(i) ?? []);
    const children = mergeRepeats(
      spans,
      merged.flatMap(i => spans[i]!.children)
    );
    const step = steps.length;
    const own = sum('own');
    steps.push({
      firstSpan: merged[0]!,
      node: first.node,
      label: first.label,
      isConstructor: first.isConstructor,
      count: merged.length,
      depth: parent === null ? 0 : steps[parent]!.depth + 1,
      own,
      inferred: sum('inferred'),
      total: sum('total'),
      from,
      errors: errorsHere,
      children: children.length,
      deepErrors: errorsHere.length
    });
    parents.push(parent);
    from += own;
    for (let i = children.length - 1; i >= 0; i--) {
      waiting.push({ spans: children[i]!, parent: step });
    }
  }
  for (let i = steps.length - 1; i > 0; i--) {
    steps[parents[i]!]!.deepErrors += steps[i]!.deepErrors;
  }
  return steps;
}

function mergeRepeats(spans: readonly Span[], siblings: readonly number[]): number[][] {
  const merged: number[][] = [];
  for (const i of siblings) {
    const last = merged[merged.length - 1];
    if (last && isRepeat(spans[last[0]!]!, spans[i]!)) {
      last.push(i);
    } else {
      merged.push([i]);
    }
  }
  return merged;
}

function isRepeat(a: Span, b: Span): boolean {
  return a.node === b.node && a.label === b.label && a.isConstructor === b.isConstructor;
}
