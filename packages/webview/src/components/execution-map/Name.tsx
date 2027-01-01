import React from 'react';
import { splitMatches, wordParts } from './search';

const breakable = (text: string) =>
  wordParts(text).flatMap((part, index) => (index ? [<wbr key={index} />, part] : [part]));

/**
 * A name that breaks between its words when it does not fit in a line, with the matches of the search marked. To a screen
 * reader each place to break is a space, so it gets the name whole.
 */
export function Name({ text, query = '' }: { text: string; query?: string }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {splitMatches(text, query).map((piece, index) =>
          index % 2 ? (
            <mark key={index} className="log-find-mark">
              {breakable(piece)}
            </mark>
          ) : (
            <React.Fragment key={index}>{breakable(piece)}</React.Fragment>
          )
        )}
      </span>
    </>
  );
}
