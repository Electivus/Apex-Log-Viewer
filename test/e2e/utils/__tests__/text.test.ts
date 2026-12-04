import { fetchUrl, textOf } from '../text';

describe('textOf', () => {
  test('keeps text, and writes a number, a bigint and a boolean as String does', () => {
    expect(textOf(' 00D000000000001 ')).toBe(' 00D000000000001 ');
    expect(textOf(63)).toBe('63');
    expect(textOf(63n)).toBe('63');
    expect(textOf(false)).toBe('false');
  });

  test('reads a value with no text of its own as empty', () => {
    for (const value of [undefined, null, {}, { message: 'nested' }, ['a'], new Error('boom'), () => 'a']) {
      expect(textOf(value)).toBe('');
    }
  });
});

describe('fetchUrl', () => {
  test('reads the URL from each form of the first argument of fetch', () => {
    const url = 'https://example.test/services/data?q=1';
    expect(fetchUrl(url)).toBe(url);
    expect(fetchUrl(new URL(url))).toBe(url);
    expect(fetchUrl(new Request(url, { method: 'POST' }))).toBe(url);
  });
});
