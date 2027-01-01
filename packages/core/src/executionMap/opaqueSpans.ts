/** Spans whose work the log does not itemise: flows, procedures and managed packages. */
import { ORG } from './accounts.js';

type Opaque = Readonly<{
  span: number;
  depth: number;
  from: number;
  account: number | null;
}>;

export class OpaqueSpans {
  readonly #bySpan = new Map<number, Opaque>();
  readonly #running = new Map<number | null, Opaque[]>();
  readonly #ended: Readonly<{ opaque: Opaque; until: number }>[] = [];

  start(opaque: Opaque): void {
    this.#bySpan.set(opaque.span, opaque);
    const running = this.#running.get(opaque.account);
    if (running) {
      running.push(opaque);
    } else {
      this.#running.set(opaque.account, [opaque]);
    }
  }

  openedBy(span: number): number | null {
    return this.#bySpan.get(span)?.from ?? null;
  }

  end(span: number, until: number): void {
    const opaque = this.#bySpan.get(span);
    if (!opaque) {
      return;
    }
    const running = this.#running.get(opaque.account)!;
    if (running[running.length - 1] === opaque) {
      running.pop();
    }
    this.#ended.push({ opaque, until });
  }

  deepest(account: number, since: number, except: number | null): number | null {
    let best: Opaque | undefined;
    const isOwn = (opaque: Opaque) => account !== ORG && opaque.account === account;
    const consider = (opaque: Opaque | undefined) => {
      if (!opaque || opaque.span === except || (opaque.account !== null && opaque.account !== account)) {
        return;
      }
      const order = best
        ? Number(isOwn(opaque)) - Number(isOwn(best)) || opaque.depth - best.depth || opaque.span - best.span
        : 1;
      if (order > 0) {
        best = opaque;
      }
    };
    for (const of of [account, null]) {
      const running = this.#running.get(of) ?? [];
      consider(running[running.length - 1]);
      consider(running[running.length - 2]);
    }
    for (let at = this.#ended.length - 1; at >= 0 && this.#ended[at]!.until > since; at--) {
      consider(this.#ended[at]!.opaque);
    }
    return best?.span ?? null;
  }
}
