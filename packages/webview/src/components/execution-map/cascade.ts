import type { Step } from '@alv/core/executionMap';

export type CascadeOptions = Readonly<{
  used: number;
  onlySpending: boolean;
  opened: ReadonlyMap<number, boolean>;
  matches: ((step: Step) => boolean) | null;
  isCode: (step: Step) => boolean;
}>;

export type CascadeRow = Readonly<{
  id: string;
  step: Step;
  indent: number;
  via: readonly Step[];
  expanded: boolean | null;
}>;

const VISIBLE_SHARE = 0.04;

type Place = { step: Step; parent: Place | null; spenders: number; opensByItself: boolean; leadsToMatch: boolean };

const spends = (step: Step) => step.total > 0 || step.deepErrors > 0;

function placeSteps(steps: readonly Step[], { used, matches }: CascadeOptions): Place[] {
  const path: Place[] = [];
  return steps.map(step => {
    path.length = step.depth;
    const place: Place = {
      step,
      parent: path[step.depth - 1] ?? null,
      spenders: 0,
      opensByItself: false,
      leadsToMatch: false
    };
    if (place.parent && spends(step)) {
      place.parent.spenders++;
    }
    const isVisible = (used > 0 && step.total / used >= VISIBLE_SHARE) || step.errors.length > 0;
    const isMatch = matches?.(step) ?? false;
    for (let above = place.parent; above && (isVisible || isMatch); above = above.parent) {
      above.opensByItself ||= isVisible;
      above.leadsToMatch ||= isMatch;
    }
    place.leadsToMatch = isMatch;
    path.push(place);
    return place;
  });
}

export function visibleRows(steps: readonly Step[], options: CascadeOptions): { rows: CascadeRow[]; hidden: number } {
  const { onlySpending, opened, matches, isCode } = options;
  const folding = onlySpending && !matches;
  const rows: CascadeRow[] = [];
  const drawn = new Map<Place, { indent: number; via: readonly Step[] }>();
  let hidden = 0;
  let hiddenBelow = Infinity;
  for (const place of placeSteps(steps, options)) {
    const { step, parent } = place;
    if (step.depth > hiddenBelow) {
      continue;
    }
    hiddenBelow = Infinity;
    if (matches ? !place.leadsToMatch : onlySpending && !spends(step)) {
      hiddenBelow = step.depth;
      hidden++;
      continue;
    }
    const above = parent && drawn.get(parent);
    const indent = above?.indent ?? 0;
    const via = above?.via ?? [];
    if (folding && parent && isCode(step) && !step.own && !step.errors.length && place.spenders === 1) {
      drawn.set(place, { indent, via: [...via, step] });
      continue;
    }
    drawn.set(place, { indent: indent + 1, via: [] });
    const canOpen = !matches && (folding ? place.spenders > 0 : step.children > 0);
    const expanded = opened.get(step.firstSpan) ?? place.opensByItself;
    rows.push({ id: String(step.firstSpan), step, indent, via, expanded: canOpen ? expanded : null });
    if (canOpen && !expanded) {
      hiddenBelow = step.depth;
    }
  }
  return { rows, hidden: matches ? 0 : hidden };
}
