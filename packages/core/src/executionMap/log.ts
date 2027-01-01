// Ported from apex-log-parser 0.5.0, Copyright (c) 2020 Certinia Inc., BSD-3-Clause: see THIRD_PARTY_NOTICES.md.
import type { EventName, EventType } from './catalog.js';
import { continuation, field, fieldText, textFrom, withoutReturn } from './line.js';

export const NO_LINE = -2;
export const EXTERNAL_LINE = -1;

export type Row = {
  type: EventType | null;
  parent: number;
  startNs: number;
  endNs: number;
  lineNumber: number;
  /** What the line of a DML states, or the exit line of a query. `null` while no line does. */
  rows: number | null;
  isFrame: boolean;
  /**
   * The log was cut inside this event, so the last thing it says may not be whole. The reader leaves out most names that may
   * not be. For a query, the cut came before the name of its object was whole: that can be custom metadata, which counts
   * toward no limit.
   */
  cut: boolean;
  subtreeEnd: number;
  namespace: string;
  from: number;
  to: number;
};

export type Reentry = Readonly<{
  package: number;
  next: number;
}>;

export class Log {
  truncated = false;
  startClockMs: number | null = null;
  readonly #firstChildren = new Map<number, Map<EventName, number | null>>();

  constructor(
    readonly source: string,
    readonly rows: readonly Row[],
    readonly reentries: readonly Reentry[]
  ) {}

  get eventCount(): number {
    return this.rows.length - 1;
  }

  row(id: number): Row {
    return this.rows[id]!;
  }

  name(id: number): EventName | undefined {
    return this.rows[id]!.type?.name;
  }

  line(id: number): string {
    const text = this.#whole(id);
    const end = text.indexOf('\n');
    return end < 0 ? text : withoutReturn(text.slice(0, end));
  }

  #whole(id: number): string {
    const { from, to } = this.row(id);
    return this.source.slice(from, to);
  }

  text(id: number): string {
    const line = this.line(id);
    switch (this.name(id)) {
      case 'CODE_UNIT_STARTED':
        return codeUnitText(line);
      case 'CONSTRUCTOR_ENTRY': {
        const signature = fieldText(line, 4);
        return fieldText(line, 5) + signature.slice(Math.max(signature.lastIndexOf('('), 0));
      }
      case 'ENTERING_MANAGED_PKG': {
        const name = fieldText(line, 2);
        return name.slice(name.lastIndexOf('.') + 1);
      }
      case 'EXCEPTION_THROWN':
        return this.#withContinuation(id, textFrom(line, 3));
      case 'FATAL_ERROR':
        return this.#withContinuation(id, textFrom(line, 2));
      case 'LIMIT_USAGE_FOR_NS':
        return this.#withContinuation(id, fieldText(line, 2));
      case 'FLOW_BULK_ELEMENT_BEGIN':
        return `${fieldText(line, 2)} - ${fieldText(line, 3)}`;
      case 'FLOW_ELEMENT_ERROR':
        return this.#flowError(id, this.#withContinuation(id, textFrom(line, 2)));
      case 'FLOW_START_INTERVIEWS_BEGIN': {
        const interview = this.#firstChild(id, 'FLOW_START_INTERVIEW_BEGIN');
        return interview === null ? '' : this.text(interview);
      }
      case 'FLOW_SUBFLOW_DETAIL':
        // The ids of the flow and of its version come after the label.
        return textFrom(line, 3).replace(/(?:\|\w*){0,2}$/, '');
      case 'METHOD_ENTRY':
        return fieldText(line, 4);
      case 'SOQL_EXECUTE_BEGIN':
        return this.#withContinuation(id, textFrom(line, 4));
      case 'SOSL_EXECUTE_BEGIN':
        return `SOSL: ${textFrom(line, 3)}`;
      case 'FLOW_START_INTERVIEW_BEGIN':
        return textFrom(line, 3);
      case 'SYSTEM_METHOD_ENTRY':
      case 'VALIDATION_RULE':
        return fieldText(line, 3);
      case 'USER_DEBUG':
        return this.#withContinuation(id, textFrom(line, 3).replaceAll('|', ' | '));
      default:
        return '';
    }
  }

  endsCut(id: number): boolean {
    const { cut, to } = this.row(id);
    return cut && this.source[to] !== '\r' && this.source[to] !== '\n';
  }

  saysNothing(id: number): boolean {
    if (!this.row(id).cut) {
      return false;
    }
    switch (this.name(id)) {
      case 'EXCEPTION_THROWN':
      case 'FATAL_ERROR':
      case 'FLOW_ELEMENT_ERROR':
        return this.text(id) === '';
      case 'ENTERING_MANAGED_PKG':
        return !field(this.line(id), 2);
      case 'FLOW_BULK_ELEMENT_BEGIN':
      case 'FLOW_SUBFLOW_DETAIL':
      case 'VALIDATION_RULE':
        return !field(this.line(id), 3);
      case 'CODE_UNIT_STARTED':
      case 'METHOD_ENTRY':
        return !field(this.line(id), 4);
      case 'CONSTRUCTOR_ENTRY':
        return !field(this.line(id), 5);
      default:
        return false;
    }
  }

  ranInterviewBefore(flow: number, id: number): boolean {
    // A log that was cut can keep the end of an interview without its start. That end is then an event of the flow.
    return (['FLOW_START_INTERVIEW_BEGIN', 'FLOW_START_INTERVIEW_END'] as const).some(name => {
      const interview = this.#firstChild(flow, name);
      return interview !== null && interview < id && interview !== this.row(id).parent;
    });
  }

  #firstChild(id: number, name: EventName): number | null {
    let known = this.#firstChildren.get(id);
    if (!known) {
      known = new Map();
      this.#firstChildren.set(id, known);
    }
    let found = known.get(name);
    if (found === undefined) {
      found = null;
      for (let child = id + 1; child < this.row(id).subtreeEnd; child = this.row(child).subtreeEnd) {
        if (this.name(child) === name) {
          found = child;
          break;
        }
      }
      known.set(name, found);
    }
    return found;
  }

  #withContinuation(id: number, first: string): string {
    const text = this.#whole(id);
    const end = text.indexOf('\n');
    const more = end < 0 ? '' : continuation(text.slice(end + 1));
    return first && more ? `${first}\n${more}` : first || more;
  }

  #flowError(id: number, text: string): string {
    const last = text.lastIndexOf('|');
    if (last < 0) {
      return text;
    }
    const before = last === 0 ? -1 : text.lastIndexOf('|', last - 1);
    if (before >= 0 && !text.includes('\n', before)) {
      return text.slice(0, before).trimEnd();
    }
    // After a cut, only the first of the two last fields can be there: a word, as `FlowRecordCreate`.
    return this.endsCut(id) && /^\w*$/.test(text.slice(last + 1)) ? text.slice(0, last).trimEnd() : text;
  }
}

function codeUnitText(line: string): string {
  const typeRef = fieldText(line, 5);
  const end = typeRef.includes(':') ? typeRef.indexOf(':') : typeRef.indexOf('/');
  return fieldText(line, 4) || fieldText(line, 3) || typeRef.slice(0, Math.max(end, 0));
}
