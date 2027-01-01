export function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ');
}

export function endOfQuoted(text: string, open: number): number {
  for (let at = open + 1; at < text.length; at++) {
    if (text[at] === '\\') {
      at++;
    } else if (text[at] === "'") {
      return at + 1;
    }
  }
  return text.length;
}

function rewrite(query: string, outside: (text: string) => string, quoted: (text: string) => string): string {
  let out = '';
  let from = 0;
  for (let open = query.indexOf("'"); open >= 0; open = query.indexOf("'", from)) {
    out += outside(query.slice(from, open));
    from = endOfQuoted(query, open);
    out += quoted(query.slice(open, from));
  }
  return out + outside(query.slice(from));
}

export function withoutStrings(query: string): string {
  return rewrite(
    query,
    text => text,
    () => "''"
  );
}

/** The query on one line. The spaces inside quotes stay, as they are part of a value. */
export function withoutLayout(query: string): string {
  return rewrite(query, collapseSpaces, text => text);
}

/** `Provisioning_Request__c` and the suffix-less name code units use are the same object. */
export function objectKey(name: string): string {
  return name.replace(/__(?:c|e|mdt|x|b)$/i, '');
}

export function afterPrefix(text: string, prefix: string): string | null {
  return text.startsWith(prefix) ? text.slice(prefix.length) : null;
}

export function withoutLastWord(text: string): string {
  let end = text.length;
  while (end > 0 && /\w/.test(text[end - 1]!)) {
    end--;
  }
  return text.slice(0, end);
}
