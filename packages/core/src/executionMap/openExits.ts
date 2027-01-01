import type { EventName } from './catalog.js';
import { NO_LINE, type Row } from './log.js';

export class OpenExits {
  readonly #byLine = new Map<EventName, Map<number, number>>();
  readonly #total = new Map<EventName, number>();

  add(row: Row): void {
    this.#count(row, 1);
  }

  remove(row: Row): void {
    this.#count(row, -1);
  }

  hasAny(exit: EventName): boolean {
    return (this.#total.get(exit) ?? 0) > 0;
  }

  /** An exit line pairs with a frame when both state the same source line, or one of them states none. */
  has(exit: EventName, lineNumber: number): boolean {
    if (lineNumber === 0 || lineNumber === NO_LINE) {
      return this.hasAny(exit);
    }
    const lines = this.#byLine.get(exit);
    return lines !== undefined && [lineNumber, 0, NO_LINE].some(line => lines.has(line));
  }

  #count(row: Row, change: number): void {
    for (const exit of row.type?.exits ?? []) {
      this.#total.set(exit, (this.#total.get(exit) ?? 0) + change);
      const lines = this.#byLine.get(exit) ?? new Map<number, number>();
      this.#byLine.set(exit, lines);
      const open = (lines.get(row.lineNumber) ?? 0) + change;
      if (open > 0) {
        lines.set(row.lineNumber, open);
      } else {
        lines.delete(row.lineNumber);
      }
    }
  }
}
