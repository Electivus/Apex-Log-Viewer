import React from 'react';
import { AlertOctagon } from 'lucide-react';
import type { Lens, MapCard, Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { describeCard, madeOf, matchingName, visitsText } from './cardText';
import type { Box } from './mapLayout';
import { Marked } from './Marked';
import { shareOfUse, usageOf } from './measure';
import { Meter } from './Meter';
import { Name } from './Name';
import type { CardDetail } from './viewport';
import type { Words } from './words';

const MOST_PARTS = 3;

export type MapCardViewProps = {
  words: Words;
  buttonRef?: React.Ref<HTMLButtonElement>;
  card: MapCard;
  transaction: Transaction;
  account: number;
  lens: Lens;
  box: Box;
  detail: CardDetail;
  query: string;
  selected: boolean;
  apart: boolean;
  tabIndex: number;
  onSelect: (node: number) => void;
  onFocus: (node: number) => void;
};

function Parts({ words, card, transaction, lens }: Pick<MapCardViewProps, 'words' | 'card' | 'transaction' | 'lens'>) {
  const parts = card.parts.filter(({ node }) => node !== card.node).sort((a, b) => b.own[lens] - a.own[lens]);
  const shown = parts.length > MOST_PARTS ? parts.slice(0, MOST_PARTS - 1) : parts;
  return (
    <span className="flex flex-col">
      {shown.map(part => (
        <span key={part.node} className="flex justify-between gap-2">
          <span className="truncate">
            <span className="text-muted-foreground">{words.shortKind(transaction.nodes[part.node]!)} </span>
            {words.nameOf(transaction, part.node)}
          </span>
          <span className="tabular-nums">{part.own[lens] > 0 ? words.amount(lens, part.own[lens]) : ''}</span>
        </span>
      ))}
      {shown.length < parts.length ? (
        <span className="text-muted-foreground">
          {words.plural(words.t.map.moreParts, parts.length - shown.length)}
        </span>
      ) : null}
    </span>
  );
}

export function MapCardView(props: MapCardViewProps) {
  const { words, card, transaction, account, lens, box, detail, query, selected, apart, tabIndex } = props;
  const node = transaction.nodes[card.node]!;
  const name = words.nameOf(transaction, card.node);
  const { used } = usageOf(transaction, account, lens);
  const own = card.own[lens];
  const inferred = card.inferred[lens];
  const share = shareOfUse(own, used);
  const match = query ? matchingName(card, transaction, words, query) : name;
  const failed = card.errors.length > 0;
  const errors = failed ? (
    <span className="em-error inline-flex shrink-0 items-center gap-1">
      <AlertOctagon className="h-[1em] w-[1em]" aria-hidden="true" />
      {words.errors(card.errors.length)}
    </span>
  ) : null;
  return (
    <button
      ref={props.buttonRef}
      type="button"
      data-card={card.node}
      aria-pressed={selected}
      aria-label={describeCard(card, transaction, account, lens, words)}
      title={name}
      tabIndex={tabIndex}
      className={cn(
        'em-card',
        failed && 'em-card-failed',
        selected && 'em-card-selected',
        (match === null || apart) && 'em-dim'
      )}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height, '--share': share } as React.CSSProperties}
      onClick={() => props.onSelect(card.node)}
      onFocus={() => props.onFocus(card.node)}
    >
      {detail === 'far' ? null : (
        <span className="flex justify-between gap-2">
          <span className="truncate text-muted-foreground">{words.kind(node)}</span>
          {errors ?? (
            <span className="shrink-0 text-muted-foreground">{visitsText(card, node, transaction, words)}</span>
          )}
        </span>
      )}
      <span className={cn('em-card-name', detail === 'far' ? 'line-clamp-2 [overflow-wrap:anywhere]' : 'truncate')}>
        {detail === 'far' ? <Name text={name} query={query} /> : <Marked text={name} query={query} />}
      </span>
      <Meter
        logged={shareOfUse(own - inferred, used)}
        inferred={shareOfUse(inferred, used)}
        className={cn('shrink-0', detail === 'far' && 'h-2.5')}
      />
      <span className="flex items-baseline justify-between gap-2 tabular-nums">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="em-card-name">{words.amount(lens, own)}</span>
          {inferred > 0 && detail !== 'far' ? (
            <span className="truncate text-muted-foreground">{words.inferred(lens, inferred)}</span>
          ) : null}
        </span>
        {detail === 'far' ? (
          (errors ?? <span className="truncate text-muted-foreground">{words.shortKind(node)}</span>)
        ) : own > 0 ? (
          <span className="shrink-0 text-muted-foreground">
            {detail === 'near' && !inferred ? words.shareOfUse(share) : words.share(share)}
          </span>
        ) : null}
      </span>
      {query && match !== null && match !== name ? (
        <span className="truncate">
          <Marked text={fillTemplate(words.t.search.contains, { name: match })} query={query} />
        </span>
      ) : detail === 'near' ? (
        <Parts words={words} card={card} transaction={transaction} lens={lens} />
      ) : detail === 'middle' ? (
        <span className="truncate text-muted-foreground">{madeOf(card, transaction, words)}</span>
      ) : null}
    </button>
  );
}
