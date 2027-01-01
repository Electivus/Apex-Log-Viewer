import type { Metric } from './contracts.js';
import { amountsOf, type LineUsage } from './limits.js';

export type Payer = Readonly<{
  /**
   * `known`: a method or a constructor of this account.
   *
   * `hidden`: inside a DML and in no frame that says whose the code is. Most of the time it is a trigger of a package, which
   * the log does not name: from `APEX_CODE,DEBUG` on, a trigger of the org has a frame of its own.
   *
   * `presumed`: the code of this account was running, but the log may leave out a package that it called.
   */
  certainty: 'known' | 'hidden' | 'presumed';
  account: number;
}>;

export type Spending = {
  readonly id: number;
  readonly payer: Payer;
  readonly one: Metric;
  rows: LineUsage['rows'];
  heldBy: number | null;
};

type Total = {
  readonly id: number;
  left: number;
  readonly restarted: boolean;
};

export type AccountTotals = Map<Metric, Total[]>;

const MOVES = 2;

const TRIES = 100_000;

export function shareOut(spendings: readonly Spending[], totals: readonly AccountTotals[]): Map<number, number> {
  return new Sharing(spendings, totals).shareOut();
}

class Sharing {
  readonly #lines: readonly Spending[];
  readonly #totals: readonly AccountTotals[];
  readonly #accounts: readonly number[];
  #tries = TRIES;

  constructor(lines: readonly Spending[], totals: readonly AccountTotals[]) {
    this.#lines = lines;
    this.#totals = totals;
    // A package can print a block and use nothing. It comes after the ones that did something, and the org comes last.
    const packages = totals.map((_, account) => account).slice(1);
    const isIdle = (account: number) => [...totals[account]!.values()].every(of => of.every(total => total.left === 0));
    this.#accounts = [...packages.filter(account => !isIdle(account)), ...packages.filter(isIdle), 0];
  }

  shareOut(): Map<number, number> {
    const ofLines = new Map<number, number>();
    const leftOver: Spending[] = [];
    for (const line of [...this.#lines].sort(byChoice)) {
      const { account, certainty } = line.payer;
      if (certainty === 'known') {
        if (this.#room(line, account) !== false || !this.#restarts(line, account)) {
          this.#take(line, account);
        }
        ofLines.set(line.id, account);
      } else if (!this.#place(line, null, MOVES)) {
        leftOver.push(line);
      }
    }
    for (const line of this.#lines) {
      if (line.heldBy !== null) {
        ofLines.set(line.id, line.heldBy);
      }
    }
    for (const line of leftOver) {
      let account = this.#restarted(line);
      if (account === undefined) {
        line.rows = null;
        account = this.#choose(line, null) ?? line.payer.account;
        this.#take(line, account);
      }
      ofLines.set(line.id, account);
    }
    return ofLines;
  }

  #place(line: Spending, leaving: number | null, moves: number): boolean {
    const free = this.#choose(line, leaving);
    if (free !== undefined) {
      this.#hold(line, free);
      return true;
    }
    if (moves === 0) {
      return false;
    }
    for (const account of this.#accounts) {
      if (account === leaving) {
        continue;
      }
      const [from, to] = this.#neighbours(line, account);
      for (let at = from; at < to; at++) {
        if (this.#tries === 0) {
          return false;
        }
        this.#tries--;
        const other = this.#lines[at]!;
        if (other.heldBy !== account || other.one !== line.one) {
          continue;
        }
        this.#giveBack(other, account);
        if (this.#room(line, account) !== false) {
          this.#hold(line, account);
          if (this.#place(other, account, moves - 1)) {
            return true;
          }
          this.#giveBack(line, account);
        }
        this.#hold(other, account);
      }
    }
    return false;
  }

  #choose(line: Spending, leaving: number | null): number | undefined {
    const { certainty, account: presumed } = line.payer;
    if (certainty === 'presumed' && presumed !== leaving && this.#room(line, presumed) !== false) {
      return presumed;
    }
    const withRoom = (room: boolean | null) =>
      this.#accounts.find(account => account !== leaving && this.#room(line, account) === room);
    return withRoom(true) ?? withRoom(null);
  }

  #restarted(line: Spending): number | undefined {
    const { certainty, account } = line.payer;
    return certainty === 'presumed' && this.#restarts(line, account)
      ? account
      : this.#accounts.find(other => this.#restarts(line, other));
  }

  #restarts(line: Spending, account: number): boolean {
    return amountsOf(line).some(([metric]) => this.#next(line, account, metric)?.restarted);
  }

  #room(line: Spending, account: number): boolean | null {
    let room: boolean | null = null;
    for (const [metric, amount] of amountsOf(line)) {
      const total = this.#next(line, account, metric);
      if (total) {
        room = room !== false && total.left >= amount;
      }
    }
    return room;
  }

  #neighbours(line: Spending, account: number): [number, number] {
    const { id } = line;
    let from = id;
    let to = id;
    for (const [metric] of amountsOf(line)) {
      const totals = this.#totals[account]!.get(metric) ?? [];
      const at = firstFrom(totals, id);
      from = Math.min(from, totals[at - 1]?.id ?? 0);
      to = Math.max(to, totals[at]?.id ?? Infinity);
    }
    return [firstFrom(this.#lines, from), firstFrom(this.#lines, to)];
  }

  #next({ id }: Spending, account: number, metric: Metric): Total | undefined {
    const totals = this.#totals[account]!.get(metric);
    return totals?.[firstFrom(totals, id)];
  }

  #take(line: Spending, account: number): void {
    for (const [metric, amount] of amountsOf(line)) {
      const total = this.#next(line, account, metric);
      if (total && total.left >= amount) {
        total.left -= amount;
      }
    }
  }

  #hold(line: Spending, account: number): void {
    this.#take(line, account);
    line.heldBy = account;
  }

  #giveBack(line: Spending, account: number): void {
    line.heldBy = null;
    for (const [metric, amount] of amountsOf(line)) {
      const total = this.#next(line, account, metric);
      if (total) {
        total.left += amount;
      }
    }
  }
}

function byChoice(a: Spending, b: Spending): number {
  const isInDoubt = ({ payer }: Spending) => Number(payer.certainty !== 'known');
  const amountOfRows = ({ rows }: Spending) => rows?.amount ?? -Number.MAX_VALUE;
  return isInDoubt(a) - isInDoubt(b) || amountOfRows(b) - amountOfRows(a);
}

function firstFrom(items: readonly Readonly<{ id: number }>[], id: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle]!.id < id) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}
