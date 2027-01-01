import React, { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import type { ExecutionMap, Lens, Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import type { Launch } from './launches';
import { LaunchCard } from './LaunchCard';
import { Legend } from './Legend';
import { MapCardView } from './MapCardView';
import { MapEdges } from './MapEdges';
import { layoutMap, neighborOf, type Box, type Direction, type Flow, type MapLayout } from './mapLayout';
import { toneOf, usageOf } from './measure';
import { useMapViewport } from './useMapViewport';
import { detailAt } from './viewport';
import type { Words } from './words';

const PAN_STEP = 60;
const ZOOM_STEP = 1.25;
const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down'
};
const PAN: Readonly<Record<Direction, readonly [number, number]>> = {
  left: [PAN_STEP, 0],
  right: [-PAN_STEP, 0],
  up: [0, PAN_STEP],
  down: [0, -PAN_STEP]
};

type MapViewProps = {
  words: Words;
  transaction: Transaction;
  map: ExecutionMap;
  launches: readonly Launch[];
  account: number;
  lens: Lens;
  query: string;
  selected: number | null;
  covered: number;
  startsFocused: boolean;
  onSelect: (node: number | null) => void;
  onShowTransaction: (logId: string) => void;
};

export function MapView(props: MapViewProps) {
  const {
    words,
    transaction,
    map,
    launches,
    account,
    lens,
    query,
    selected,
    covered,
    startsFocused,
    onSelect,
    onShowTransaction
  } = props;
  const t = words.t.map;
  const helpId = useId();
  const layoutFor = useMemo(() => {
    const made: Partial<Record<Flow, MapLayout>> = {};
    return (flow: Flow) => (made[flow] ??= layoutMap(map, launches, flow));
  }, [map, launches]);
  const entry = map.cardOf[0]!;
  const { layout, setStage, viewport, smooth, dragHandlers, fit, zoomBy, pan, reveal } = useMapViewport(
    layoutFor,
    entry,
    covered
  );
  const [focused, setFocused] = useState<number | string | null>(null);

  const reachable = new Map<number | string, Box>(
    [...layout.boxes].filter(
      ([key]) => typeof key === 'number' || launches.some(({ id, launched }) => id === key && launched)
    )
  );
  const tabStop = [focused, selected, entry].filter(key => key !== null).find(key => reachable.has(key));

  const entryRef = useRef<HTMLButtonElement>(null);
  const focusEntry = useEffectEvent(() => {
    if (startsFocused) {
      entryRef.current?.focus();
    }
  });
  useEffect(() => focusEntry(), []);

  const revealSelected = useEffectEvent((node: number) => {
    const box = layout.boxes.get(node);
    if (box) {
      reveal(box);
    }
  });
  useEffect(() => {
    if (selected !== null) {
      revealSelected(selected);
    }
  }, [selected]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const direction = ARROWS[event.key];
    if (direction && event.target === event.currentTarget) {
      pan(...PAN[direction]);
    } else if (direction) {
      const next = tabStop === undefined ? undefined : neighborOf(reachable, tabStop, direction);
      if (next !== undefined) {
        const cards = event.currentTarget.querySelectorAll<HTMLElement>('[data-card]');
        [...cards].find(card => card.dataset.card === String(next))?.focus({ preventScroll: true });
      }
    } else if (event.key === '+' || event.key === '=') {
      zoomBy(ZOOM_STEP);
    } else if (event.key === '-') {
      zoomBy(1 / ZOOM_STEP);
    } else if (event.key === '0') {
      fit();
    } else {
      return;
    }
    event.preventDefault();
  };

  const onFocusCard = (key: number | string) => {
    setFocused(key);
    // A press of the mouse focuses too, and moving the card under the pointer would lose the click.
    const box = layout.boxes.get(key);
    if (box && document.activeElement?.matches(':focus-visible')) {
      reveal(box);
    }
  };

  const linked = new Set(map.edges.flatMap(({ from, to }) => (from === selected || to === selected ? [from, to] : [])));
  const hasSelection = map.cards.some(({ node }) => node === selected);
  const detail = detailAt(viewport.zoom);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={setStage}
        role="group"
        aria-label={words.plural(t.label, map.cards.length)}
        aria-describedby={helpId}
        tabIndex={0}
        data-testid="execution-map"
        className="em-focus relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-clip active:cursor-grabbing"
        onKeyDown={onKeyDown}
        onClick={event => {
          if (!(event.target as Element).closest('button')) {
            onSelect(null);
          }
        }}
        {...dragHandlers}
      >
        <p id={helpId} className="sr-only">
          {t.help}
        </p>
        <div
          className={cn(`em-canvas em-${toneOf(usageOf(transaction, account, lens))}`, smooth && 'em-canvas-smooth')}
          style={
            {
              width: layout.size.width,
              height: layout.size.height,
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
              '--zoom': viewport.zoom
            } as React.CSSProperties
          }
        >
          <MapEdges
            words={words}
            layout={layout}
            map={map}
            transaction={transaction}
            account={account}
            lens={lens}
            selected={selected}
          />
          {map.cards.map(card => (
            <MapCardView
              key={card.node}
              buttonRef={card.node === entry ? entryRef : undefined}
              words={words}
              card={card}
              transaction={transaction}
              account={account}
              lens={lens}
              box={layout.boxes.get(card.node)!}
              detail={detail}
              query={query}
              selected={card.node === selected}
              apart={hasSelection && card.node !== selected && !linked.has(card.node)}
              tabIndex={card.node === tabStop ? 0 : -1}
              onSelect={node => onSelect(node === selected ? null : node)}
              onFocus={onFocusCard}
            />
          ))}
          {launches.map(launch => (
            <LaunchCard
              key={launch.id}
              words={words}
              launch={launch}
              box={layout.boxes.get(launch.id)!}
              detail={detail}
              query={query}
              apart={hasSelection && launch.from !== selected}
              tabIndex={launch.id === tabStop ? 0 : -1}
              onShow={onShowTransaction}
              onFocus={onFocusCard}
            />
          ))}
        </div>
        {map.cards.length === 1 && launches.length === 0 ? (
          <p className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-xs text-muted-foreground">
            {t.single}
          </p>
        ) : null}
      </div>
      <div
        className="flex shrink-0 items-center gap-2 border-t border-border py-0.5 pl-2"
        style={{ paddingRight: covered + 8 }}
      >
        <Legend words={words} transaction={transaction} account={account} lens={lens} edges={map.edges.length > 0} />
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="min-h-6 w-6"
            aria-label={t.zoomOut}
            title={t.zoomOut}
            onClick={() => zoomBy(1 / ZOOM_STEP)}
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <output className="w-10 text-center text-xs tabular-nums">{words.share(viewport.zoom)}</output>
          <Button
            variant="ghost"
            size="icon"
            className="min-h-6 w-6"
            aria-label={t.zoomIn}
            title={t.zoomIn}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button variant="outline" size="sm" className="min-h-6" title={t.fitTitle} onClick={fit}>
            <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
            {t.fit}
          </Button>
        </div>
      </div>
    </div>
  );
}
