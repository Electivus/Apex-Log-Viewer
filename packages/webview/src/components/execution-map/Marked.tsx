import React from 'react';
import { splitMatches } from './search';

export function Marked({ text, query }: { text: string; query: string }) {
  return splitMatches(text, query).map((piece, index) =>
    index % 2 ? (
      <mark key={index} className="log-find-mark">
        {piece}
      </mark>
    ) : (
      piece
    )
  );
}
