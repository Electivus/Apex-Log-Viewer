// Ported from apex-log-parser 0.5.0, Copyright (c) 2020 Certinia Inc., BSD-3-Clause: see THIRD_PARTY_NOTICES.md.
import { eventType, startsAName, type EventName, type EventType } from './catalog.js';
import {
  beforeMaxSizeMarker,
  field,
  fieldText,
  integer,
  isSettingsLine,
  isTypeName,
  readMarker,
  rowsIn,
  startsNextTime,
  startsTimestamp,
  strictTimestamp,
  textFrom,
  timestamp,
  wallClock,
  type Marker
} from './line.js';
import { EXTERNAL_LINE, Log, NO_LINE, type Reentry, type Row } from './log.js';
import { DEFAULT, Namespaces, type Stated } from './namespaces.js';
import { OpenExits } from './openExits.js';
import { collapseSpaces, withoutStrings } from './text.js';

type Next = Readonly<{
  type: EventType;
  from: number;
  to: number;
  at: number;
  lineNumber: number;
  opens: boolean;
  isFrame: boolean;
  namespace: Stated;
  rows: number;
  cut: boolean;
  atMaxSize: boolean;
}>;

type OpenFrame = {
  id: number;
  lastChild: number | null;
  package: number | null;
};

type LineKind =
  | Readonly<{ kind: 'event'; next: Next }>
  | Readonly<{ kind: 'cut'; marker: Marker }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'notEvent' }>;

export function readLog(source: string): Log {
  return new LogReader(source).read();
}

class LogReader {
  readonly #source: string;
  #pos: number;
  #next: Next | null = null;
  readonly #rows: Row[] = [];
  readonly #ends: (number | null)[] = [];
  readonly #inheritsNamespace: boolean[] = [];
  readonly #frames: OpenFrame[] = [];
  readonly #openExits = new OpenExits();
  readonly #namespaces = new Namespaces();
  readonly #reentries: Reentry[] = [];
  #last: Readonly<{ id: number; type: EventType }> | null = null;
  #lastLine = 0;
  #lastAt = 0;
  #lastRowAt = 0;
  #mergedTail: number | null = null;
  #discontinuity = false;
  #maxSizeAt = 0;
  #truncated = false;
  #eventLines: EventLines;

  constructor(source: string) {
    this.#source = source;
    this.#eventLines = new EventLines(source);
    this.#pos = this.#eventLines.firstFrom(0)?.start ?? 0;
    this.#addRow({
      type: null,
      parent: 0,
      startNs: 0,
      endNs: 0,
      lineNumber: NO_LINE,
      rows: null,
      isFrame: true,
      cut: false,
      subtreeEnd: 1,
      namespace: DEFAULT,
      from: 0,
      to: 0
    });
    this.#frames.push({ id: 0, lastChild: null, package: null });
  }

  read(): Log {
    this.#readNext();
    while (this.#next || this.#frames.length > 1) {
      if (!this.#next) {
        // A method or a query that throws can lack its exit line. The execution and a code unit have one even then.
        this.#truncated ||=
          this.#openExits.hasAny('EXECUTION_FINISHED') || this.#openExits.hasAny('CODE_UNIT_FINISHED');
        this.#endAtLogEnd(false);
      } else if (this.#frames.length === 1) {
        this.#place(this.#next);
      } else {
        this.#step(this.#next);
      }
    }
    return this.#finish();
  }

  #addRow(row: Row, inheritsNamespace = false): number {
    this.#ends.push(null);
    this.#inheritsNamespace.push(inheritsNamespace);
    return this.#rows.push(row) - 1;
  }

  #step(next: Next): void {
    const frame = this.#top().id;
    this.#discontinuity ||= next.type.name === 'EXCEPTION_THROWN' || next.type.name === 'FATAL_ERROR';
    const isExit = next.type.shape === 'exit';
    if (this.#rows[frame]!.type?.shape === 'closedByNextLine') {
      if (isExit || next.opens) {
        this.#ends[frame] = next.at;
        this.#pop();
        return;
      }
    } else if (isExit) {
      this.#ends[frame] = next.at;
      if (this.#closes(frame, next.type.name, next.lineNumber)) {
        this.#discontinuity = false;
        this.#takeExit(frame, next);
        this.#pop();
        this.#advance(frame, next);
        return;
      }
      if (this.#discontinuity || this.#openExits.has(next.type.name, next.lineNumber)) {
        this.#pop();
        return;
      }
    }
    if (this.#discontinuity && this.#maxSizeAt !== 0 && next.at > this.#maxSizeAt) {
      this.#endAtLogEnd(true);
    } else if (next.type.name === 'EXECUTION_STARTED') {
      this.#discontinuity = false;
      this.#endAtLogEnd(false);
    } else {
      this.#place(next);
    }
  }

  #top(): OpenFrame {
    return this.#frames[this.#frames.length - 1]!;
  }

  #pop(): void {
    const row = this.#rows[this.#frames.pop()!.id]!;
    row.subtreeEnd = this.#rows.length;
    this.#openExits.remove(row);
  }

  #closes(frame: number, exit: EventName, lineNumber: number): boolean {
    const row = this.#rows[frame]!;
    const none = (line: number) => line === 0 || line === NO_LINE;
    const pairs = row.lineNumber === lineNumber || none(lineNumber) || none(row.lineNumber);
    return pairs && row.type !== null && row.type.exits.includes(exit);
  }

  #canEndWith(count: number): boolean {
    return !this.#truncated && !this.#frames.slice(0, count).some(({ id }) => this.#rows[id]!.type?.shape === 'frame');
  }

  #canEndIn(type: EventType, lineNumber: number): boolean {
    let leftOpen = this.#frames.length;
    if (type.shape === 'exit') {
      const closed = this.#frames.map(({ id }) => this.#closes(id, type.name, lineNumber)).lastIndexOf(true);
      // After an exception, an exit that fits no open frame closes them all.
      leftOpen = closed >= 0 ? closed : this.#discontinuity ? 1 : leftOpen;
    }
    return this.#canEndWith(leftOpen);
  }

  #canEndInText(): boolean {
    return !this.#truncated && this.#frames.length === 1 && this.#last !== null && this.#last.type.takesText;
  }

  #takeExit(frame: number, exit: Next): void {
    const row = this.#rows[frame]!;
    if (row.type?.name === 'SOQL_EXECUTE_BEGIN') {
      row.rows = exit.cut ? 0 : exit.rows;
    } else if (row.type?.name === 'METHOD_ENTRY' && exit.namespace !== null) {
      this.#inheritsNamespace[frame] = false;
      if (row.namespace !== exit.namespace) {
        row.namespace = exit.namespace;
        this.#inheritAgain(frame);
      }
    }
  }

  #inheritAgain(frame: number): void {
    let id = frame + 1;
    while (id < this.#rows.length) {
      const row = this.#rows[id]!;
      if (this.#inheritsNamespace[id]) {
        row.namespace = this.#rows[row.parent]!.namespace;
        id++;
      } else {
        id = row.subtreeEnd;
      }
    }
  }

  #endAtLogEnd(atMaxSize: boolean): void {
    const { id, lastChild } = this.#top();
    const inside =
      lastChild === null ? this.#rows[id]!.startNs : (this.#ends[lastChild] ?? this.#rows[lastChild]!.startNs);
    const end = Math.max(this.#lastRowAt, inside);
    this.#ends[id] = end;
    if (atMaxSize) {
      this.#maxSizeAt = end;
    }
    this.#pop();
  }

  #place(next: Next): void {
    const frame = this.#top();
    const atTopLevel = this.#frames.length === 1;
    if (frame.lastChild !== null) {
      const { type } = this.#rows[frame.lastChild]!;
      if (type?.isFrame && type.name !== 'ENTERING_MANAGED_PKG' && this.#ends[frame.lastChild]) {
        frame.package = null;
      }
    }
    const namespace = next.namespace ?? this.#rows[frame.id]!.namespace;
    const isPackage = next.type.name === 'ENTERING_MANAGED_PKG' && !next.cut;
    if (atTopLevel) {
      this.#mergedTail = null;
    }
    this.#lastRowAt = next.at;
    if (isPackage && frame.package !== null && this.#rows[frame.package]!.namespace === namespace) {
      if (atTopLevel) {
        this.#mergedTail = next.at;
      }
      this.#reentries.push({ package: frame.package, next: this.#rows.length });
      this.#ends[frame.package] = next.at;
      frame.lastChild = frame.package;
      this.#advance(frame.package, next);
      return;
    }
    const row: Row = {
      type: next.type,
      parent: frame.id,
      startNs: next.at,
      endNs: next.at,
      lineNumber: next.lineNumber,
      rows: next.type.name === 'DML_BEGIN' && !next.cut ? next.rows : null,
      isFrame: next.isFrame,
      cut: next.cut,
      subtreeEnd: this.#rows.length + 1,
      namespace,
      from: next.from,
      to: next.to
    };
    const id = this.#addRow(row, next.namespace === null);
    frame.lastChild = id;
    if (isPackage) {
      frame.package = id;
    }
    if (next.opens) {
      this.#frames.push({ id, lastChild: null, package: null });
      this.#openExits.add(row);
    }
    this.#advance(id, next);
  }

  #advance(id: number, event: Next): void {
    this.#last = { id, type: event.type };
    this.#lastLine = event.from;
    this.#lastAt = event.at;
    this.#truncated ||= event.cut;
    if (event.atMaxSize) {
      this.#reachMaxSize();
    }
    this.#readNext();
  }

  #reachMaxSize(): void {
    this.#truncated = true;
    this.#maxSizeAt = this.#lastAt;
  }

  #readNext(): void {
    this.#next = this.#scan();
    if (!this.#next) {
      this.#leaveQueryOpen();
    }
    if (this.#last?.type.name === 'ENTERING_MANAGED_PKG') {
      this.#ends[this.#last.id] = this.#next ? this.#next.at : this.#lastAt;
    }
  }

  #scan(): Next | null {
    const source = this.#source;
    while (this.#pos < source.length) {
      const from = this.#pos;
      const lineEnd = source.indexOf('\n', from);
      const end = lineEnd < 0 ? source.length : lineEnd;
      this.#pos = end + 1;
      const to = end > from && source[end - 1] === '\r' ? end - 1 : end;
      if (from === to) {
        continue;
      }
      const ended = to < source.length;
      const read = this.#readLine(from, to, ended);
      if (read.kind === 'event') {
        return read.next;
      }
      if (read.kind === 'cut') {
        this.#takeMarker(read.marker);
      } else if (read.kind === 'notEvent') {
        if (lineEnd >= 0 && this.#last && this.#opensLog(from, to, this.#pos)) {
          this.#pos = source.length;
          return null;
        }
        this.#takeOtherLine(from, to, ended);
      }
    }
    return null;
  }

  /** The line opens another log: a line of debug levels, after which the clock starts again. */
  #opensLog(from: number, to: number, next: number): boolean {
    const line = this.#source.slice(from, to);
    if (!isSettingsLine(line)) {
      return false;
    }
    let first = strictTimestamp(this.#source, next);
    if (first === null && /^\d{1,3}\./.test(line) && !/\d/.test(this.#source[next] ?? '')) {
      first = this.#eventLines.firstFrom(next)?.at ?? null;
    }
    return first !== null && first < this.#lastAt;
  }

  #takeOtherLine(from: number, to: number, ended: boolean): void {
    if (!this.#last) {
      return;
    }
    const line = this.#source.slice(from, to);
    const marker = readMarker(line);
    if (marker) {
      this.#takeMarker(marker);
      return;
    }
    const beforeMarker = beforeMaxSizeMarker(line);
    const cut = beforeMarker !== null || (!ended && !this.#canEndWith(this.#frames.length));
    const row = this.#rows[this.#last.id]!;
    // What comes after a cut can be of another event.
    if (this.#last.type.takesText && !row.cut) {
      const shown = cut ? wholeCharacters(beforeMarker ?? line) : line;
      if (shown !== '') {
        row.to = from + shown.length;
      }
      row.cut = cut;
    }
    this.#truncated ||= cut;
    if (beforeMarker !== null) {
      this.#reachMaxSize();
    }
  }

  #takeMarker(marker: Marker): void {
    if (!this.#last) {
      return;
    }
    this.#leaveQueryOpen();
    if (this.#last.type.name === 'LIMIT_USAGE_FOR_NS') {
      this.#rows[this.#last.id]!.cut = true;
    }
    if (marker === 'maxSize') {
      this.#reachMaxSize();
    } else {
      this.#truncated = true;
    }
  }

  #leaveQueryOpen(): void {
    if (this.#last?.type.name === 'SOQL_EXECUTE_BEGIN') {
      this.#rows[this.#last.id]!.cut = true;
    }
  }

  #readLine(from: number, to: number, ended: boolean): LineKind {
    const text = this.#source.slice(from, to);
    const beforeMarker = beforeMaxSizeMarker(text);
    const hasMarker = beforeMarker !== null;
    const written = beforeMarker ?? text;
    if (written !== '' && this.#isCutInName(written, ended, hasMarker)) {
      return { kind: 'cut', marker: hasMarker ? 'maxSize' : 'skipped' };
    }
    const unreadable: LineKind = hasMarker ? { kind: 'cut', marker: 'maxSize' } : { kind: 'unreadable' };
    const pipe = written.indexOf('|');
    if (pipe < 0) {
      return { kind: 'notEvent' };
    }
    const name = fieldText(written, 1);
    const type = eventType(name);
    if (!type) {
      return isTypeName(name) ? unreadable : { kind: 'notEvent' };
    }
    const at = timestamp(written.slice(0, pipe));
    const lacksFields = lacksItsEnd(type.name, written);
    if (at === null || (lacksFields && strictTimestamp(written) === null)) {
      return unreadable;
    }
    const lineNumber = type.statesLine ? readLineNumber(written) : NO_LINE;
    const isLeaf = type.name === 'VF_APEX_CALL_START' && isPageCallWithoutCode(written);
    const opens = type.staysOpen && !isLeaf;
    const waitsForAnExit = opens && type.shape === 'frame';
    const cut = hasMarker || lacksFields || (!ended && (waitsForAnExit || !this.#canEndIn(type, lineNumber)));
    const line = cut ? readable(type.name, written) : text;
    return {
      kind: 'event',
      next: {
        // `CALLOUT_REQUEST` can also be the start of `CALLOUT_REQUEST_PREPARE`, which is no callout. Either way it is an event.
        type:
          type.name === 'CALLOUT_REQUEST' && written.length === pipe + 1 + name.length
            ? eventType('CALLOUT_REQUEST_PREPARE')!
            : type,
        from,
        to: from + line.length,
        at,
        lineNumber,
        opens,
        isFrame: type.isFrame && !isLeaf,
        namespace: this.#namespaces.read(type.name, line, cut),
        rows: type.name === 'DML_BEGIN' ? rowsIn(line, 5) : type.name === 'SOQL_EXECUTE_END' ? rowsIn(line, 3) : 0,
        cut,
        atMaxSize: hasMarker
      }
    };
  }

  #isCutInName(line: string, ended: boolean, beforeMarker: boolean): boolean {
    const pipe = line.indexOf('|');
    if (pipe >= 0) {
      const part = line.slice(pipe + 1);
      const startsACountedOne = COUNTED.some(name => name !== part && name.startsWith(part));
      const startsOne = startsACountedOne || ((beforeMarker || !ended) && startsAName(part));
      return startsOne && strictTimestamp(line) !== null;
    }
    if (beforeMarker) {
      return startsTimestamp(line);
    }
    return !ended && !this.#canEndInText() && startsNextTime(line, this.#source.slice(this.#lastLine));
  }

  #finish(): Log {
    const rows = this.#rows;
    let first: Row | undefined;
    let lastEnd = 0;
    for (let id = 1; id < rows.length; id = rows[id]!.subtreeEnd) {
      const row = rows[id]!;
      first ??= row.startNs === 0 ? undefined : row;
      lastEnd = this.#ends[id] || row.startNs;
    }
    rows.forEach((row, id) => {
      row.endNs = this.#ends[id] ?? row.startNs;
    });
    const whole = rows[0]!;
    whole.startNs = first?.startNs ?? 0;
    whole.endNs = this.#mergedTail ?? lastEnd;
    whole.subtreeEnd = rows.length;
    const log = new Log(this.#source, rows, this.#reentries);
    log.startClockMs = first ? wallClock(log.line(rows.indexOf(first))) : null;
    log.truncated = this.#truncated;
    for (let id = 1; id < rows.length; id++) {
      const row = rows[id]!;
      if (row.cut && log.name(id) === 'SOQL_EXECUTE_BEGIN') {
        row.cut = !namesItsObject(log, id);
        log.truncated ||= row.cut;
      }
    }
    return log;
  }
}

class EventLines {
  readonly #source: string;
  #searched = { from: 0, start: -1, at: 0 as number | null };

  constructor(source: string) {
    this.#source = source;
  }

  firstFrom(from: number): { start: number; at: number } | null {
    const known = this.#searched;
    if (from < known.from || from > known.start) {
      this.#searched = { from, ...this.#search(from) };
    }
    const { start, at } = this.#searched;
    return at === null ? null : { start, at };
  }

  #search(from: number): { start: number; at: number | null } {
    for (let start = from; start < this.#source.length;) {
      const at = strictTimestamp(this.#source, start);
      if (at !== null) {
        return { start, at };
      }
      const end = this.#source.indexOf('\n', start);
      if (end < 0) {
        break;
      }
      start = end + 1;
    }
    return { start: this.#source.length, at: null };
  }
}

function namesItsObject(log: Log, id: number): boolean {
  const query = withoutStrings(collapseSpaces(log.text(id))) + (log.endsCut(id) ? '' : ' ');
  let depth = 0;
  for (const [found] of query.matchAll(/[()]|\bFROM \w+(?=\W)/gi)) {
    if (found === '(') {
      depth++;
    } else if (found === ')') {
      depth--;
    } else if (depth === 0) {
      return true;
    }
  }
  return false;
}

const COUNTED: readonly EventName[] = ['CALLOUT_REQUEST', 'DML_BEGIN', 'SOQL_EXECUTE_BEGIN', 'SOQL_EXECUTE_END'];

function lacksItsEnd(name: EventName, line: string): boolean {
  const lacks = (i: number, start: string) => start.startsWith(fieldText(line, i));
  switch (name) {
    case 'DML_BEGIN':
      return lacks(5, 'Rows:');
    case 'SOQL_EXECUTE_BEGIN':
      return field(line, 4) === undefined;
    case 'SOQL_EXECUTE_END':
      return lacks(3, 'Rows:');
    case 'CALLOUT_REQUEST': {
      const request = 'System.HttpRequest[';
      return lacks(3, request) || (fieldText(line, 3).startsWith(request) && !line.endsWith(']'));
    }
    default:
      return false;
  }
}

function readable(name: EventName, written: string): string {
  const upToTheLast = (...ends: string[]) =>
    written.slice(0, Math.max(...ends.map(end => written.lastIndexOf(end))) + 1);
  switch (name) {
    case 'METHOD_ENTRY':
    case 'CONSTRUCTOR_ENTRY':
    case 'SYSTEM_METHOD_ENTRY':
      return upToTheLast('|', '.', '(');
    case 'CODE_UNIT_STARTED':
      return upToTheLast('|', '(');
    case 'METHOD_EXIT':
    case 'ENTERING_MANAGED_PKG':
    case 'LIMIT_USAGE_FOR_NS':
    case 'VALIDATION_RULE':
    case 'FLOW_BULK_ELEMENT_BEGIN':
    case 'FLOW_SUBFLOW_DETAIL':
      return upToTheLast('|');
    case 'FLOW_START_INTERVIEW_BEGIN':
      return written.slice(0, written.length - textFrom(written, 3).length);
    default:
      return wholeCharacters(written);
  }
}

/** `text` without the character that a cut left incomplete at the end, which the browser decodes to U+FFFD. */
function wholeCharacters(text: string): string {
  return text.endsWith('\uFFFD') ? text.slice(0, -1) : text;
}

/** The value in `[12]` or `[EXTERNAL]`. */
function readLineNumber(line: string): number {
  const stated = fieldText(line, 2);
  if (stated === '[EXTERNAL]') {
    return EXTERNAL_LINE;
  }
  return stated.startsWith('[') && stated.endsWith(']') ? (integer(stated.slice(1, -1)) ?? NO_LINE) : NO_LINE;
}

/** A Visualforce call with no method runs no Apex when its class is not a full name, or is one of the platform's. */
function isPageCallWithoutCode(line: string): boolean {
  if (fieldText(line, 4) !== '') {
    return false;
  }
  const name = fieldText(line, 5) || fieldText(line, 3);
  return (
    !name.includes(' ') ||
    /pagemessagescomponentcontroller|pagemessagecomponentcontroller|severitymessages/.test(name.toLowerCase())
  );
}
