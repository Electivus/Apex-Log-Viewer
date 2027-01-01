import type { Span } from './contracts.js';

export function runsInsideItself(spans: readonly Span[], keys: readonly (number | null)[]): boolean[] {
  const inside = spans.map(() => false);
  const open = new Map<number, number>();
  const path = [{ span: 0, next: 0 }];
  const move = (span: number, by: number) => {
    const key = keys[span] ?? null;
    if (key !== null) {
      const around = open.get(key) ?? 0;
      inside[span] ||= by > 0 && around > 0;
      open.set(key, around + by);
    }
  };
  move(0, 1);
  while (path.length > 0) {
    const top = path[path.length - 1]!;
    const child = spans[top.span]!.children[top.next++];
    if (child === undefined) {
      move(top.span, -1);
      path.pop();
    } else {
      move(child, 1);
      path.push({ span: child, next: 0 });
    }
  }
  return inside;
}
