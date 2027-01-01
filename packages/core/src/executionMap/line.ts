// Ported from apex-log-parser 0.5.0, Copyright (c) 2020 Certinia Inc., BSD-3-Clause: see THIRD_PARTY_NOTICES.md.

export function field(line: string, i: number): string | undefined {
  const from = startOfField(line, i);
  if (from === undefined) {
    return undefined;
  }
  const end = line.indexOf('|', from);
  return line.slice(from, end < 0 ? undefined : end);
}

export function fieldText(line: string, i: number): string {
  return field(line, i) ?? '';
}

export function textFrom(line: string, i: number): string {
  const from = startOfField(line, i);
  return from === undefined ? '' : line.slice(from);
}

function startOfField(line: string, i: number): number | undefined {
  let from = 0;
  for (; i > 0; i--) {
    const pipe = line.indexOf('|', from);
    if (pipe < 0) {
      return undefined;
    }
    from = pipe + 1;
  }
  return from;
}

export function rowsIn(line: string, i: number): number {
  const count = /^Rows:(-?)(\d+)$/.exec(fieldText(line, i));
  const rows = integer(count?.[2] ?? '') ?? 0;
  return count?.[1] ? 0 - rows : rows; // `-rows` makes -0 of 0
}

export function integer(digits: string): number | null {
  const n = /^\d+$/.test(digits) ? Number(digits) : Infinity;
  return n <= Number.MAX_SAFE_INTEGER ? n : null;
}

/** The nanoseconds in `16:04:02.1 (1234)`. */
export function timestamp(text: string): number | null {
  const open = text.indexOf('(');
  return open >= 0 && text.endsWith(')') ? integer(text.slice(open + 1, -1)) : null;
}

const STRICT_TIMESTAMP = /\d\d:\d\d:\d\d\.\d+ \((\d+)\)\|/y;

export function strictTimestamp(source: string, from = 0): number | null {
  STRICT_TIMESTAMP.lastIndex = from;
  const match = STRICT_TIMESTAMP.exec(source);
  return match && (integer(match[1]!) ?? Infinity);
}

export function startsTimestamp(text: string): boolean {
  const clock = text.slice(0, 9).replace(/\d/g, '0');
  return '00:00:00.'.startsWith(clock) && /^\d*(?: ?| \(\d*\)?)$/.test(text.slice(9));
}

const LONGEST_TRANSACTION_SECONDS = 600;
const DAY_SECONDS = 86_400;

/**
 * Whether the time of the event after the one on line `last` can start with `text`. The clock can go back from one event
 * to the next, but a transaction runs for up to 10 minutes, so its events are no further apart, in either direction.
 */
export function startsNextTime(text: string, last: string): boolean {
  if (!startsTimestamp(text) || strictTimestamp(last) === null) {
    return false;
  }
  const lastAt = Number(last.slice(0, 2)) * 3600 + Number(last.slice(3, 5)) * 60 + Number(last.slice(6, 8));
  const clock = text.slice(0, 8);
  const two = (n: number) => String(n).padStart(2, '0');
  for (let at = lastAt - LONGEST_TRANSACTION_SECONDS; at <= lastAt + LONGEST_TRANSACTION_SECONDS; at++) {
    const second = (at + DAY_SECONDS) % DAY_SECONDS;
    const shown = `${two(Math.floor(second / 3600))}:${two(Math.floor(second / 60) % 60)}:${two(second % 60)}`;
    if (shown.startsWith(clock)) {
      return true;
    }
  }
  return false;
}

/**
 * Milliseconds since midnight in the `HH:MM:SS.f` a line starts with. The fraction is a count of milliseconds with no zeros
 * before it: `.3` is 3 ms, not 300.
 */
export function wallClock(line: string): number | null {
  const match = /^(\d{1,2}):(\d\d):(\d\d)\.(\d+)\s/.exec(line);
  if (!match) {
    return null;
  }
  const [, hours, minutes, seconds, milliseconds] = match.map(Number) as [number, number, number, number, number];
  return (hours * 3600 + minutes * 60 + seconds) * 1e3 + milliseconds;
}

export function isTypeName(text: string): boolean {
  return /^[A-Z_]+$/.test(text);
}

const MAX_SIZE = ' MAXIMUM DEBUG LOG SIZE REACHED ';

/**
 * What comes before `*** MAXIMUM DEBUG LOG SIZE REACHED ***` at the end of a line, which the platform cut there. The cut can
 * leave half of a Windows line end.
 */
export function beforeMaxSizeMarker(text: string): string | null {
  if (!text.includes(MAX_SIZE)) {
    return null;
  }
  const line = trimEndOf(text, ' ');
  const body = trimEndOf(line, '*');
  if (body.length === line.length || !body.endsWith(MAX_SIZE)) {
    return null;
  }
  const head = body.slice(0, -MAX_SIZE.length);
  const before = trimEndOf(head, '*');
  return before.length < head.length ? withoutReturn(before) : null;
}

function trimEndOf(text: string, character: string): string {
  let end = text.length;
  while (text[end - 1] === character) {
    end--;
  }
  return text.slice(0, end);
}

export function withoutReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** A line the platform writes where it dropped part of the log. */
export type Marker = 'skipped' | 'maxSize';

export function readMarker(line: string): Marker | null {
  if (/^\*\*\* Skipped \d[\d,]* bytes of detailed log *$/.test(line)) {
    return 'skipped';
  }
  return beforeMaxSizeMarker(line) === '' ? 'maxSize' : null;
}

/** The line of debug levels that opens a log: `68.0 APEX_CODE,FINEST;APEX_PROFILING,...`. */
export function isSettingsLine(line: string): boolean {
  return /^\d+\.\d+\sAPEX_CODE,\w+;APEX_PROFILING,.+$/.test(line);
}

export function continuation(text: string): string {
  const lines = text.split('\n');
  return lines
    .map((line, i) => (i < lines.length - 1 ? withoutReturn(line) : line))
    .filter(line => line !== '' && readMarker(line) === null && !isTypeName(fieldText(line, 1)))
    .join('\n');
}
