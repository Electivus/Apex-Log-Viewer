/**
 * A value of unknown type as text: a string as it is, a number, bigint or boolean as `String` writes it, and ''
 * for anything else. `String(value)` writes an object as '[object Object]' and null as 'null'.
 */
export function textOf(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
    case 'boolean':
      return String(value);
    default:
      return '';
  }
}

/** The URL a `fetch` call asked for, whichever form its first argument took. */
export function fetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}
