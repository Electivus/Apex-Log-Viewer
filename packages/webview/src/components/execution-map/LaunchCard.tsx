import React from 'react';
import { cn } from '../../lib/utils';
import { isLinkable } from './cycle';
import { launchName, type Launch } from './launches';
import type { Box } from './mapLayout';
import type { CardDetail } from './viewport';
import { Marked } from './Marked';
import { Name } from './Name';
import { matchesQuery } from './search';
import type { Words } from './words';

/** What became of a launch: short for the card, and in full for its title. */
function stateOf({ kind, launched, takenBack }: Launch, t: Words['t']['map']): [string, string] {
  if (launched) {
    return [t.openTransaction, t.openTransaction];
  }
  if (takenBack) {
    return [t.takenBack, t.takenBackTitle];
  }
  return isLinkable(kind) ? [t.notLoaded, t.notLoaded] : [t.notLinked, t.notLinkedTitle];
}

export function LaunchCard({
  words,
  launch,
  box,
  detail,
  query,
  apart,
  tabIndex,
  onShow,
  onFocus
}: {
  words: Words;
  launch: Launch;
  box: Box;
  detail: CardDetail;
  query: string;
  apart: boolean;
  tabIndex: number;
  onShow: (logId: string) => void;
  onFocus: (id: string) => void;
}) {
  const t = words.t.map;
  const name = launchName(launch, words);
  const [state, explained] = stateOf(launch, t);
  const title = `${name}, ${explained}`;
  const style = { left: box.x, top: box.y, width: box.width, height: box.height };
  const className = cn('em-card em-card-launch', (apart || !matchesQuery(name, query)) && 'em-dim');
  const content = (
    <>
      <span className="truncate text-muted-foreground">{words.t.dispatches[launch.kind]}</span>
      <span
        className={cn('em-card-name shrink-0', detail === 'far' ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'truncate')}
      >
        {detail === 'far' ? <Name text={name} query={query} /> : <Marked text={name} query={query} />}
      </span>
      {detail === 'far' ? null : <span className="truncate text-muted-foreground">{state}</span>}
    </>
  );
  if (!launch.launched) {
    return (
      <div className={className} style={style} title={title}>
        {content}
      </div>
    );
  }
  const { logId } = launch.launched.log;
  return (
    <button
      type="button"
      data-card={launch.id}
      className={className}
      style={style}
      title={title}
      tabIndex={tabIndex}
      onClick={() => onShow(logId)}
      onFocus={() => onFocus(launch.id)}
    >
      {content}
    </button>
  );
}
