export const matchesQuery = (text: string, query: string) => text.toLowerCase().includes(query);

export const normalizeQuery = (query: string) => query.trim().toLowerCase();

export const wordParts = (text: string) => text.split(/(?<=[./]|[^_]_)(?=[^_./])|(?<=[a-z\d])(?=[A-Z])/);

export function splitMatches(text: string, query: string): string[] {
  if (!query) {
    return [text];
  }
  const lower = text.toLowerCase();
  // Lower case can change the length of a text, and then the places in one are not those of the other.
  if (lower.length !== text.length) {
    return [text];
  }
  const pieces: string[] = [];
  let from = 0;
  for (let at = lower.indexOf(query); at >= 0; at = lower.indexOf(query, from)) {
    pieces.push(text.slice(from, at), text.slice(at, at + query.length));
    from = at + query.length;
  }
  pieces.push(text.slice(from));
  return pieces;
}
