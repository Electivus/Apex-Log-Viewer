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

export function withoutStrings(query: string): string {
  let out = '';
  let from = 0;
  for (let open = query.indexOf("'"); open >= 0; open = query.indexOf("'", from)) {
    out += `${query.slice(from, open)}''`;
    from = endOfQuoted(query, open);
  }
  return out + query.slice(from);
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
