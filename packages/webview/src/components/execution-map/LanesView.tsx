import React, { useMemo } from 'react';
import { AlertOctagon } from 'lucide-react';
import type { ExecutionMap, Lens, Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { describeCard, matchingName } from './cardText';
import { buildCurve, buildLanes } from './lanes';
import { Legend } from './Legend';
import { Marked } from './Marked';
import { shareOfUse, toneOf, usageOf } from './measure';
import { Meter } from './Meter';
import type { Words } from './words';

const LANE = 'grid w-full grid-cols-[clamp(200px,26%,250px)_minmax(0,1fr)] border-b border-border/60 pr-4 text-left';
const TICKS = [0, 0.25, 0.5, 0.75, 1];

type LanesViewProps = {
  words: Words;
  transaction: Transaction;
  map: ExecutionMap;
  account: number;
  lens: Lens;
  query: string;
  selected: number | null;
  onSelect: (node: number | null) => void;
};

export function LanesView({ words, transaction, map, account, lens, query, selected, onSelect }: LanesViewProps) {
  const t = words.t.lanes;
  const usage = usageOf(transaction, account, lens);
  const lanes = useMemo(() => buildLanes(transaction, map, lens), [transaction, map, lens]);
  const curve = useMemo(() => buildCurve(transaction, account, lens), [transaction, account, lens]);
  const { start, end } = transaction.spans[0]!;
  return (
    <div className={`em-${toneOf(usage)} flex min-h-0 flex-1 flex-col`}>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="min-w-[640px]">
          <div className={cn(LANE, 'sticky top-0 z-10 border-border bg-background')}>
            <div className="flex flex-col px-3 py-1.5">
              <span className="font-semibold">
                {lens === 'time'
                  ? t.accumulatedTime
                  : fillTemplate(t.accumulated, { lens: words.metric(lens, transaction.accounts[account]!) })}
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">
                {usage.limit !== null
                  ? fillTemplate(t.used, { used: words.whole(usage.used), limit: words.whole(usage.limit) })
                  : lens === 'time'
                    ? t.noLimitForTime
                    : words.t.gauges.noLimit}
              </span>
            </div>
            <div aria-hidden="true" className={cn('relative', curve ? 'h-24' : 'h-10')}>
              {curve ? (
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="block h-full w-full">
                  <path className="em-curve-area" d={`${curve.path} V100 Z`} />
                  <path className="em-curve-line" d={curve.path} />
                </svg>
              ) : null}
              {typeof curve?.limitAt === 'number' ? (
                <div className="em-limit-line absolute inset-x-0" style={{ top: `${curve.limitAt}%` }}>
                  <span className="em-error absolute left-1 top-0.5 text-xs">
                    {fillTemplate(t.limit, { limit: words.whole(usage.limit ?? 0) })}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
          <ul aria-label={t.label} className="m-0 list-none p-0">
            {lanes.map(({ card, blocks, errors }) => {
              const name = words.nameOf(transaction, card.node);
              const match = query ? matchingName(card, transaction, words, query) : name;
              const isSelected = card.node === selected;
              return (
                <li key={card.node}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={describeCard(card, transaction, account, lens, words)}
                    className={cn(LANE, 'em-row em-focus', isSelected && 'em-row-selected', match === null && 'em-dim')}
                    onClick={() => onSelect(isSelected ? null : card.node)}
                  >
                    <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 px-3 py-1 leading-tight">
                      <span className="truncate text-xs text-muted-foreground">
                        {match === null || match === name ? (
                          words.shortKind(transaction.nodes[card.node]!)
                        ) : (
                          <Marked text={fillTemplate(words.t.search.contains, { name: match })} query={query} />
                        )}
                      </span>
                      {errors.length ? (
                        <span className="em-error inline-flex items-center justify-end gap-1 text-xs">
                          <AlertOctagon className="h-3 w-3" aria-hidden="true" />
                          {words.errors(errors.length)}
                        </span>
                      ) : (
                        <span />
                      )}
                      <span className="truncate font-semibold" title={name}>
                        <Marked text={name} query={query} />
                      </span>
                      <span className="text-right tabular-nums text-muted-foreground">
                        {words.amount(lens, card.own[lens])}
                      </span>
                      <Meter
                        logged={shareOfUse(card.own[lens] - card.inferred[lens], usage.used)}
                        inferred={shareOfUse(card.inferred[lens], usage.used)}
                        className="col-span-2 mt-0.5 h-1"
                      />
                    </span>
                    <span className="relative min-h-[38px]">
                      {blocks.map(({ span, left, width, value, inferred, milliseconds }) => {
                        const share = shareOfUse(value, usage.used);
                        return (
                          <span
                            key={span}
                            className="em-block absolute inset-y-1.5 px-0.5 text-xs leading-6"
                            style={{ left: `${left}%`, width: `${width}%`, '--share': share } as React.CSSProperties}
                            title={fillTemplate(t.run, {
                              name,
                              value: [words.amount(lens, value), inferred > 0 && `(${words.inferred(lens, inferred)})`]
                                .filter(Boolean)
                                .join(' '),
                              time: words.milliseconds(milliseconds)
                            })}
                          >
                            {lens !== 'time' && share >= 0.02 ? words.amount(lens, value) : null}
                            {inferred > 0 ? (
                              <Meter
                                logged={shareOfUse(value - inferred, value)}
                                inferred={shareOfUse(inferred, value)}
                                className="absolute inset-x-0 bottom-0 h-1"
                              />
                            ) : null}
                          </span>
                        );
                      })}
                      {errors.map((at, index) => (
                        <span
                          key={index}
                          className="em-error-mark absolute inset-y-0 w-[3px] -translate-x-1/2"
                          style={{ left: `${at}%` }}
                        />
                      ))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div aria-hidden="true" className={cn(LANE, 'border-b-0')}>
            <span />
            <span className="relative h-7 text-xs tabular-nums text-muted-foreground">
              {TICKS.map(tick => (
                <span
                  key={tick}
                  className={cn(
                    'absolute top-1.5 whitespace-nowrap',
                    tick === 1 ? '-translate-x-full' : tick > 0 && '-translate-x-1/2'
                  )}
                  style={{ left: `${tick * 100}%` }}
                >
                  {words.milliseconds(((end - start) * tick) / 1e6)}
                </span>
              ))}
            </span>
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-border px-2 py-1">
        <Legend words={words} transaction={transaction} account={account} lens={lens} />
      </div>
    </div>
  );
}
