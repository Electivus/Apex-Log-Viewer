// Ported from apex-log-parser 0.5.0, Copyright (c) 2020 Certinia Inc., BSD-3-Clause: see THIRD_PARTY_NOTICES.md.
import type { EventName } from './catalog.js';
import { field, fieldText } from './line.js';

export const DEFAULT = 'default';

export type Stated = string | null;

export class Namespaces {
  readonly #known = new Set<string>();

  read(event: EventName, line: string, cut: boolean): Stated {
    switch (event) {
      case 'CUMULATIVE_LIMIT_USAGE':
      case 'CUMULATIVE_PROFILING':
      case 'CUMULATIVE_PROFILING_BEGIN':
      case 'DML_BEGIN':
      case 'EXECUTION_STARTED':
      case 'LIMIT_USAGE':
        return this.#state(DEFAULT);
      case 'METHOD_ENTRY':
        return this.#ofMethod(fieldText(line, 4), cut);
      case 'METHOD_EXIT':
        return this.#ofMethodExit(field(line, 4) ?? fieldText(line, 3));
      case 'CONSTRUCTOR_ENTRY':
        return this.#ofConstructor(fieldText(line, 5));
      case 'CODE_UNIT_STARTED':
        return this.#state(namespaceOfCodeUnit(line)) ?? this.#state(DEFAULT);
      case 'ENTERING_MANAGED_PKG': {
        const name = fieldText(line, 2);
        return this.#state(name.slice(name.lastIndexOf('.') + 1));
      }
      case 'LIMIT_USAGE_FOR_NS': {
        const name = fieldText(line, 2);
        return this.#state(withoutBrackets(name)) ?? this.#state(DEFAULT);
      }
      default:
        return null;
    }
  }

  #state(name: string): Stated {
    if (name === '') {
      return null;
    }
    this.#known.add(name);
    return name;
  }

  #ofMethod(signature: string, cut: boolean): Stated {
    const open = signature.indexOf('(');
    const dot = signature.indexOf('.');
    if (signature.startsWith('System.Type.forName(') || (open < 0 && !cut) || dot < 0) {
      return null;
    }
    const first = signature.slice(0, dot);
    const count = dots(open < 0 ? signature : signature.slice(0, open));
    // `Outer.load(` is a class and its method, even when a unit `Outer.Inner` made `Outer` look like a namespace.
    if (this.#known.has(first) && (count > 1 || open < 0)) {
      return first;
    }
    switch (count) {
      case 3:
        return this.#state(first);
      case 1:
        return this.#state(DEFAULT);
      default:
        return null;
    }
  }

  /** The first exit of a class names the class alone, and not a method. */
  #ofMethodExit(name: string): Stated {
    const dot = name.indexOf('.');
    return dot >= 0 && !name.endsWith(')') ? this.#state(name.slice(0, dot)) : null;
  }

  #ofConstructor(name: string): Stated {
    const dot = name.indexOf('.');
    if (dot < 0) {
      return null;
    }
    const first = name.slice(0, dot);
    if (this.#known.has(first)) {
      return first;
    }
    return dots(name) === 2 ? this.#state(first) : null;
  }
}

function namespaceOfCodeUnit(line: string): string {
  const unit = fieldText(line, 3);
  const typeRef = fieldText(line, 5);
  const typed = typeRef || fieldText(line, 4) || unit;
  const split = typed.includes(':') ? typed.indexOf(':') : typed.indexOf('/');
  const unitType = typed.slice(0, Math.max(split, 0));
  const name = fieldText(line, 4) || unit || unitType;
  switch (unitType) {
    case 'EventService': {
      const object = typed.slice(split + 1);
      return object.slice(0, Math.max(object.indexOf('__'), 0));
    }
    case 'Validation':
    case 'Workflow':
    case 'Flow':
      return '';
    case 'VF':
      return namespaceOfPage(name);
    case 'apex': {
      const scheme = name.indexOf('apex://');
      return name.slice(scheme < 0 ? 6 : scheme + 7, Math.max(name.indexOf('.'), 0));
    }
    case '__sfdc_trigger': {
      const parts = typeRef.split('/', 4);
      return parts.length === 3 ? parts[1]! : '';
    }
    default: {
      const bracket = name.lastIndexOf('(');
      const head = bracket < 0 ? name : name.slice(0, bracket + 1);
      const count = dots(head);
      return count === 2 || (count === 1 && bracket < 0) ? head.slice(0, head.indexOf('.')) : '';
    }
  }
}

/** Between the second `/` and the first `__`. */
function namespaceOfPage(page: string): string {
  const end = page.indexOf('__');
  const first = page.indexOf('/');
  const second = first < 0 ? -1 : page.indexOf('/', first + 1);
  return end < 0 || second < 0 ? '' : page.slice(Math.min(end, second + 1), Math.max(end, second + 1));
}

function withoutBrackets(name: string): string {
  let from = 0;
  let to = name.length;
  const isBracket = (at: number) => name[at] === '(' || name[at] === ')';
  while (from < to && isBracket(from)) {
    from++;
  }
  while (to > from && isBracket(to - 1)) {
    to--;
  }
  return name.slice(from, to);
}

function dots(text: string): number {
  let count = 0;
  for (let at = text.indexOf('.'); at >= 0; at = text.indexOf('.', at + 1)) {
    count++;
  }
  return count;
}
