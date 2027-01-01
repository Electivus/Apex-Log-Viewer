import type { CardDetail, DetailUse, ExecutionMap, MapCard, Transaction } from './contracts.js';

/**
 * What ran inside `card`, one entry for each distinct text of a component. A class can be part of several cards, and each
 * card has only the visits that are its own.
 */
export function cardDetails({ details }: Transaction, { cardOf }: ExecutionMap, card: MapCard): CardDetail[] {
  return details.flatMap((of, node) =>
    of.flatMap(({ uses, ...detail }): CardDetail[] => {
      const isHere = (use: DetailUse) => cardOf[use.span] === card.node;
      const here = uses.filter(isHere);
      if (here.length === 0) {
        return [];
      }
      const sum = { count: 0, rows: 0, time: 0 };
      const packaged = new Map<number, number>();
      for (const use of here) {
        sum.count += use.count;
        sum.rows += use.rows;
        let around = use.within;
        while (around !== null && !isHere(uses[around]!)) {
          around = uses[around]!.within;
        }
        sum.time += around === null ? use.time : 0;
        for (const { account, count } of use.packaged) {
          packaged.set(account, (packaged.get(account) ?? 0) + count);
        }
      }
      return [{ ...detail, ...sum, node, packaged: Array.from(packaged, ([account, count]) => ({ account, count })) }];
    })
  );
}
