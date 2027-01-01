import React, { useMemo, useState } from 'react';
import { AlertOctagon, ChevronDown, ChevronRight } from 'lucide-react';
import { buildSteps, type ExecutionMap, type Lens, type Step, type Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { useGridList } from '../custom-logs/useGridList';
import { stepMatches } from './cardText';
import { visibleRows, type CascadeRow } from './cascade';
import { Legend } from './Legend';
import { Marked } from './Marked';
import { toneOf, usageOf } from './measure';
import type { Words } from './words';

const ROW_HEIGHT = 26;
const INDENT = 14;
/** Percent of the column that the deepest step is moved by at most, so that its name keeps its place. */
const WIDEST_INDENT = 30;
const COLUMNS = 'grid grid-cols-[minmax(280px,7fr)_60px_60px_72px_minmax(130px,4fr)] items-center gap-2 px-2';

type CascadeViewProps = {
  words: Words;
  transaction: Transaction;
  map: ExecutionMap;
  account: number;
  lens: Lens;
  query: string;
  onlySpending: boolean;
  selected: number | null;
  onSelect: (node: number) => void;
};

function Track({ step, used }: { step: Step; used: number }) {
  const scale = 100 / (used || 1);
  const place = (from: number, width: number) => ({ left: `${from * scale}%`, width: `${width * scale}%` });
  const logged = step.own - step.inferred;
  return (
    <span aria-hidden="true" className="relative block h-3 overflow-hidden">
      <span className="em-track-total absolute inset-y-0 min-w-px" style={place(step.from, step.total)} />
      <span className="em-logged absolute inset-y-0" style={place(step.from, logged)} />
      <span className="em-inferred absolute inset-y-0" style={place(step.from + logged, step.inferred)} />
    </span>
  );
}

export function CascadeView(props: CascadeViewProps) {
  const { words, transaction, map, account, lens, query, onlySpending, selected, onSelect } = props;
  const t = words.t.cascade;
  const [opened, setOpened] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [active, setActive] = useState<string | undefined>(undefined);
  const usage = usageOf(transaction, account, lens);
  const metric = words.metric(lens, transaction.accounts[account]!);
  const steps = useMemo(() => buildSteps(transaction, lens, account), [transaction, lens, account]);
  const { rows, hidden } = useMemo(
    () =>
      visibleRows(steps, {
        used: usage.used,
        onlySpending,
        opened,
        matches: query ? step => stepMatches(step, transaction, words, query) : null,
        isCode: step => transaction.nodes[step.node]!.kind === 'apex'
      }),
    [steps, usage.used, onlySpending, opened, query, words, transaction]
  );

  const deepest = rows.reduce((most, { indent }) => Math.max(most, indent), 1);

  const choose = (row: CascadeRow) => {
    setActive(row.id);
    onSelect(map.cardOf[row.step.firstSpan]!);
  };
  const toggle = ({ step, expanded }: CascadeRow) =>
    setOpened(previous => new Map(previous).set(step.firstSpan, !expanded));
  const grid = useGridList(rows, active, choose, {
    itemSize: ROW_HEIGHT,
    overscanCount: 12,
    onOpen: row => {
      if (row.expanded !== null) {
        toggle(row);
      }
    }
  });

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const at = rows.findIndex(({ id }) => id === active);
    const row = rows[at];
    if (row && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      const opens = event.key === 'ArrowRight';
      if (row.expanded === !opens) {
        toggle(row);
      } else if (!opens) {
        const parent = rows
          .slice(0, at)
          .reverse()
          .find(({ indent }) => indent < row.indent);
        if (parent) {
          choose(parent);
        }
      }
      return;
    }
    grid.onKeyDown(event);
  };

  const rowId = (id: string) => `cascade-step-${id}`;
  const isActiveDrawn = grid.virtualItems.some(({ index }) => rows[index]?.id === active);
  return (
    <div className={`em-${toneOf(usage)} flex min-h-0 flex-1 flex-col`}>
      <div
        role="treegrid"
        aria-label={t.label}
        aria-rowcount={rows.length + 1}
        aria-activedescendant={active !== undefined && isActiveDrawn ? rowId(active) : undefined}
        tabIndex={0}
        className="em-focus relative min-h-0 flex-1"
        onKeyDown={onKeyDown}
      >
        <div ref={grid.setScroller} role="presentation" className="absolute inset-0 overflow-auto scroll-pt-[25px]">
          <div role="presentation" className="min-w-[680px]">
            <div
              role="row"
              aria-rowindex={1}
              className={cn(
                COLUMNS,
                'sticky top-0 z-10 h-6 border-b border-border bg-background text-xs text-muted-foreground'
              )}
            >
              <span role="columnheader">{t.step}</span>
              <span role="columnheader" className="text-right">
                {t.own}
              </span>
              <span role="columnheader" className="text-right">
                {t.inferred}
              </span>
              <span role="columnheader" className="text-right">
                {t.total}
              </span>
              <span role="columnheader" aria-label={t.scale} className="flex justify-between tabular-nums">
                <span>{words.amount(lens, 0)}</span>
                <span>
                  {usage.limit && usage.used >= usage.limit
                    ? fillTemplate(t.limit, {
                        value: words.amount(lens, usage.used),
                        limit: words.whole(usage.limit)
                      })
                    : words.amount(lens, usage.used)}
                </span>
              </span>
            </div>
            <div ref={grid.setBody} role="presentation" className="relative" style={{ height: grid.totalSize }}>
              {grid.virtualItems.map(({ index, offset, size }) => {
                const row = rows[index];
                if (!row) {
                  return null;
                }
                const { step, indent, via, expanded } = row;
                const node = transaction.nodes[step.node]!;
                const name = words.nameOf(transaction, step.node);
                const label = step.isConstructor ? words.t.constructorStep : step.label;
                const through = [...new Set(via.map(({ node: passed }) => words.nameOf(transaction, passed)))].filter(
                  passed => passed !== name
                );
                const isSelected = map.cardOf[step.firstSpan] === selected;
                const Caret = expanded ? ChevronDown : ChevronRight;
                return (
                  <div
                    key={row.id}
                    id={rowId(row.id)}
                    role="row"
                    aria-level={indent + 1}
                    aria-rowindex={index + 2}
                    aria-expanded={expanded ?? undefined}
                    aria-selected={isSelected}
                    className={cn(
                      COLUMNS,
                      'em-row absolute inset-x-0 cursor-pointer border-b border-border/40 text-[13px] tabular-nums',
                      isSelected && 'em-row-selected',
                      row.id === active && 'em-row-active'
                    )}
                    style={{ top: offset, height: size }}
                    onClick={() => choose(row)}
                  >
                    <span
                      role="gridcell"
                      className="flex min-w-0 items-center gap-1.5"
                      style={{
                        paddingLeft: `min(${indent * INDENT}px, ${(indent / deepest) * WIDEST_INDENT}%)`
                      }}
                    >
                      {expanded === null ? (
                        <span className="w-4 shrink-0" />
                      ) : (
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={fillTemplate(expanded ? t.collapse : t.expand, { name })}
                          className="shrink-0"
                          onClick={event => {
                            event.stopPropagation();
                            toggle(row);
                          }}
                        >
                          <Caret className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {step.depth ? words.shortKind(node) : words.t.entries[transaction.entry]}
                      </span>
                      <span className="truncate" title={name}>
                        <Marked text={name} query={query} />
                      </span>
                      {label ? (
                        <span className="min-w-0 max-w-max flex-[20_1_0] truncate text-muted-foreground" title={label}>
                          <Marked text={label} query={step.isConstructor ? '' : query} />
                        </span>
                      ) : null}
                      {step.count > 1 ? (
                        <span className="shrink-0 font-semibold">{`${words.whole(step.count)}×`}</span>
                      ) : null}
                      {step.errors.length ? (
                        <span
                          className="em-error inline-flex min-w-3 max-w-max flex-[1000_1_0] items-center gap-1 text-xs"
                          title={words.errors(step.errors.length)}
                        >
                          <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{words.errors(step.errors.length)}</span>
                        </span>
                      ) : null}
                      {through.length ? (
                        <span
                          className="min-w-0 max-w-max flex-[1_1_0] truncate text-xs text-muted-foreground"
                          title={through.join(', ')}
                        >
                          {fillTemplate(t.via, { names: through.join(', ') })}
                        </span>
                      ) : null}
                    </span>
                    <span role="gridcell" className="text-right">
                      {step.own ? words.amount(lens, step.own) : ''}
                    </span>
                    <span role="gridcell" className="text-right text-muted-foreground">
                      {step.inferred ? words.amount(lens, step.inferred) : ''}
                    </span>
                    <span role="gridcell" className="text-right">
                      {step.total ? words.amount(lens, step.total) : ''}
                    </span>
                    <span role="gridcell">
                      <Track step={step} used={usage.used} />
                    </span>
                  </div>
                );
              })}
            </div>
            {rows.length === 0 ? (
              <p className="m-0 px-3 py-2 text-muted-foreground">
                {query ? t.noMatch : fillTemplate(t.empty, { lens: metric })}
              </p>
            ) : hidden > 0 ? (
              <p className="m-0 px-3 py-2 text-xs text-muted-foreground">
                {words.plural(t.hidden, hidden, { lens: metric })}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-border px-2 py-1">
        <Legend words={words} transaction={transaction} account={account} lens={lens} />
      </div>
    </div>
  );
}
