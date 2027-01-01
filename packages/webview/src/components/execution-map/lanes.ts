import type { ExecutionMap, Lens, MapCard, Transaction } from '@alv/core/executionMap';
import { shareOfUse, usageOf } from './measure';

export type LaneBlock = Readonly<{
  span: number;
  left: number;
  width: number;
  value: number;
  /** The part of `value` that no line of the log states. */
  inferred: number;
  milliseconds: number;
}>;
export type Lane = Readonly<{ card: MapCard; blocks: readonly LaneBlock[]; errors: readonly number[] }>;

export type Curve = Readonly<{
  path: string;
  limitAt: number | null;
}>;

const SMALLEST_GAP = 0.05;

function timeScale({ spans }: Transaction) {
  const { start, end } = spans[0]!;
  const length = end - start || 1;
  return (at: number) => Math.min(100, Math.max(0, (100 * (at - start)) / length));
}

export function buildLanes(transaction: Transaction, map: ExecutionMap, lens: Lens): Lane[] {
  const placeOf = timeScale(transaction);
  return map.cards.map(card => {
    let edge = -1;
    const blocks = card.runs.flatMap(({ span, own, inferred }) => {
      const { start, end } = transaction.spans[span]!;
      const left = placeOf(start);
      const right = placeOf(end);
      if (right - edge < SMALLEST_GAP && !own[lens]) {
        return [];
      }
      edge = right;
      return [
        {
          span,
          left,
          width: right - left,
          value: own[lens],
          inferred: inferred[lens],
          milliseconds: (end - start) / 1e6
        }
      ];
    });
    return { card, blocks, errors: card.errors.map(error => placeOf(transaction.errors[error]!.at)) };
  });
}

export function buildCurve(transaction: Transaction, account: number, lens: Lens): Curve | null {
  if (lens === 'time') {
    return null;
  }
  const { used, limit } = usageOf(transaction, account, lens);
  const track = transaction.accounts[account]!.track[lens];
  const placeOf = timeScale(transaction);
  const peak = track.reduce((max, [, value]) => Math.max(max, value), used);
  const top = Math.max(peak, limit && shareOfUse(peak, limit) > 0.5 ? limit : 0) * 1.08 || 1;
  const heightOf = (value: number) => 100 - (100 * value) / top;
  const path = ['M0,100', ...track.map(([at, value]) => `H${placeOf(at)} V${heightOf(value)}`), 'H100'].join(' ');
  return { path, limitAt: limit && limit <= top ? heightOf(limit) : null };
}
