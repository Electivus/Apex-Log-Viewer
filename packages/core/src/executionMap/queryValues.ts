import { endOfQuoted } from './text.js';

export function withoutValues(query: string): string {
  const items = listItems(query);
  let out = '';
  let from = 0;
  for (let at = 0; at < query.length;) {
    let end = endOfValue(query, items, at);
    if (end === null) {
      at++;
      continue;
    }
    for (let next = nextInList(query, end); next !== null; next = nextInList(query, end)) {
      const endOfNext = endOfValue(query, items, next);
      if (endOfNext === null) {
        break;
      }
      end = endOfNext;
    }
    out += `${query.slice(from, at)}?`;
    from = end;
    at = end;
  }
  return out + query.slice(from);
}

function nextInList(query: string, at: number): number | null {
  const comma = skipSpaces(query, at);
  return query[comma] === ',' ? skipSpaces(query, comma + 1) : null;
}

function skipSpaces(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at]!)) {
    at++;
  }
  return at;
}

function endOfValue(query: string, items: ReadonlySet<number>, at: number): number | null {
  if (query[at] === "'") {
    return endOfQuoted(query, at);
  }
  if (at > 0 && /\w/.test(query[at - 1]!)) {
    return null;
  }
  const money = endOfMatch(/[A-Z]{3}(?=\d)[\d.]+(?![\w.])/y, query, at);
  if (money === null) {
    return endOfMatch(/[+-]?\d[\w+\-.:]*/y, query, at);
  }
  // Anywhere but after a comparison or in the list of an `IN` it is a name, as in `:VAR1`, `SELECT COL1` and `FROM OBJ1`.
  let before = at;
  while (before > 0 && /\s/.test(query[before - 1]!)) {
    before--;
  }
  return items.has(before) || /[=<>]/.test(query[before - 1] ?? '') ? money : null;
}

function endOfMatch(pattern: RegExp, text: string, at: number): number | null {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : null;
}

function listItems(query: string): Set<number> {
  const items = new Set<number>();
  let inList = false;
  let start = 0;
  for (const { 0: mark, index } of query.matchAll(/[(),]/g)) {
    const text = query.slice(start, index).trim();
    // With a space inside, it is not an item but a subquery, as in `IN (SELECT Id, COL1`.
    inList = mark === '(' ? /(?<!\w)IN$/i.test(text.slice(-3)) : mark === ',' && inList && !/\s/.test(text);
    start = index + 1;
    if (inList) {
      items.add(start);
    }
  }
  return items;
}
