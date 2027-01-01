import { ORG } from './accounts.js';
import type { DetailKind, DetailNote, MapNode, Metric, NodeKind } from './contracts.js';
import { perMetric } from './limits.js';
import { objectKey } from './text.js';

export type DraftNode = { -readonly [Key in keyof MapNode]: MapNode[Key] };

export type Spent = { own: Record<Metric, number>; inferred: Record<Metric, number> };

export type DraftSpan = {
  parent: number | null;
  node: number;
  label: string | null;
  isConstructor: boolean;
  start: number;
  end: number;
  self: number;
  waiting: number;
  depth: number;
  rowsIn: number | null;
  /** By account. CPU is only in the one of the org: its limit is one for the whole transaction. */
  spent: Map<number, Spent>;
  nearestOrgCaller: number | null;
};

export type DraftDetail = {
  kind: DetailKind;
  label: string | null;
  count: number;
  rows: number;
  time: number;
  note: DetailNote | null;
  packaged: Map<number, number>;
  timed: number;
};

export function spentOf(span: DraftSpan, account: number): Spent {
  let spent = span.spent.get(account);
  if (!spent) {
    spent = { own: perMetric(() => 0), inferred: perMetric(() => 0) };
    span.spent.set(account, spent);
  }
  return spent;
}

export class Components {
  readonly nodes: DraftNode[] = [];
  readonly spans: DraftSpan[] = [];
  readonly details: DraftDetail[][] = [];
  readonly #nodeIds = new Map<string, number>();
  /** The objects whose names differ only in the suffix. */
  readonly #objects = new Map<string, number[]>();
  /** The objects that only a code unit named, maybe without the suffix. */
  readonly #shortNamed = new Set<number>();
  readonly #detailIds: Map<string, DraftDetail>[] = [];

  node(kind: Exclude<NodeKind, 'object'>, name: string | null): number {
    const key = `${kind}:${name ?? ''}`;
    const known = this.#nodeIds.get(key);
    if (known !== undefined) {
      return known;
    }
    const id = this.#add(kind, name);
    this.#nodeIds.set(key, id);
    return id;
  }

  /** The object that a DML names. */
  object(name: string): number {
    const alike = this.#alike(name);
    const id =
      alike.find(other => this.nodes[other]!.name === name) ??
      alike.find(other => this.#shortNamed.has(other)) ??
      this.#addObject(name, alike);
    this.nodes[id]!.name = name;
    this.#shortNamed.delete(id);
    return id;
  }

  /** The object that a code unit names, maybe without the suffix, while `running` runs. */
  objectOfUnit(name: string, running: number): number {
    if (objectKey(name) !== name) {
      return this.object(name);
    }
    const alike = this.#alike(name);
    const known = alike.includes(running)
      ? running
      : (alike.find(other => this.nodes[other]!.name === name) ?? alike[0]);
    if (known !== undefined) {
      return known;
    }
    const id = this.#addObject(name, alike);
    this.#shortNamed.add(id);
    return id;
  }

  #alike(name: string): number[] {
    const key = objectKey(name);
    const alike = this.#objects.get(key) ?? [];
    this.#objects.set(key, alike);
    return alike;
  }

  #addObject(name: string, alike: number[]): number {
    const id = this.#add('object', name);
    alike.push(id);
    return id;
  }

  #add(kind: NodeKind, name: string | null): number {
    this.details.push([]);
    this.#detailIds.push(new Map());
    return this.nodes.push({ kind, name, remote: false }) - 1;
  }

  kindAt(span: number): NodeKind {
    return this.nodes[this.spans[span]!.node]!.kind;
  }

  open(
    parent: number | null,
    node: number,
    at: number,
    { label = null, isConstructor = false, codeOf = null }: SpanOptions = {}
  ): number {
    const caller = parent === null ? null : this.spans[parent]!;
    const id = this.spans.length;
    this.spans.push({
      parent,
      node,
      label: label || null,
      isConstructor,
      start: at,
      end: at,
      self: 0,
      waiting: 0,
      depth: caller ? caller.depth + 1 : 0,
      rowsIn: null,
      spent: new Map(),
      nearestOrgCaller: caller && (codeOf === null || codeOf === ORG ? id : caller.nearestOrgCaller)
    });
    return id;
  }

  detail(span: number, kind: DetailKind, label: string | null, event: number): DraftDetail {
    const { node } = this.spans[span]!;
    const key = `${kind}:${label ?? ''}`;
    let detail = this.#detailIds[node]!.get(key);
    if (!detail) {
      detail = {
        kind,
        label: label || null,
        count: 0,
        rows: 0,
        time: 0,
        note: null,
        packaged: new Map(),
        timed: event
      };
      this.#detailIds[node]!.set(key, detail);
      this.details[node]!.push(detail);
    }
    return detail;
  }
}

export type SpanOptions = Readonly<{ label?: string | null; isConstructor?: boolean; codeOf?: number | null }>;
