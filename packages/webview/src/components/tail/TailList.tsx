import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { decodeLogLine } from '@alv/protocol/logText';
import type { Messages } from '../../i18n';
import { List, type DynamicRowHeight, type ListImperativeAPI, type RowComponentProps } from 'react-window';
import { apexLineStyle, categoryStyle, contentHighlightRules, highlightContent, parseApexLine } from '../../utils/tail';

type TailListProps = {
  lines: string[];
  filteredIndexes: number[];
  /** Sequence number of `lines[0]`: how many lines left the buffer before it since the panel opened. */
  firstLineSeq: number;
  selectedIndex?: number;
  onSelectIndex: (idx: number) => void;
  colorize: boolean;
  running: boolean;
  listRef: React.RefObject<ListImperativeAPI | null>;
  /** The list's scroll element, once `listRef` can scroll it, and null when the list goes away. */
  onListElementChange?: (element: HTMLDivElement | null) => void;
  /** Keep the newest line in view while true (Auto-scroll). */
  follow: boolean;
  t: Messages;
  onAtBottomChange?: (atBottom: boolean) => void;
  virtualListComponent?: typeof List;
};

/** The list token is unset in High Contrast, where the editor selection is solid white; the row keeps its outline there. */
const SELECTED_ROW_BACKGROUND = 'var(--vscode-list-activeSelectionBackground, transparent)';

/** Distance from the end, in px, that still counts as being at the bottom. */
const AT_BOTTOM_THRESHOLD = 4;

/** Height a row counts until it is measured, close to one line at the default font. */
const DEFAULT_ROW_HEIGHT = 18;

const sepStyle: React.CSSProperties = { opacity: 0.4 };
const timeStyle: React.CSSProperties = { opacity: 0.6 };
const debugMsgStyle: React.CSSProperties = { color: 'var(--vscode-charts-blue)' };

type TailRowProps = {
  lines: readonly string[];
  filteredIndexes: readonly number[];
  firstLineSeq: number;
  selectedIndex: number | undefined;
  onSelectIndex: (idx: number) => void;
  colorize: boolean;
  t: Messages;
};

type LineSeqSource = Pick<TailRowProps, 'filteredIndexes' | 'firstLineSeq'>;

/** A line keeps its sequence number while older lines leave the buffer, so it keys the row and its height. */
const lineSeqAt = (index: number, { filteredIndexes, firstLineSeq }: LineSeqSource) => {
  const fullIdx = filteredIndexes[index];
  return fullIdx === undefined ? undefined : firstLineSeq + fullIdx;
};

const tailRowKey = (index: number, rowProps: TailRowProps) => lineSeqAt(index, rowProps) ?? `index-${index}`;

const lineSeqOf = (row: Element) => Number(row.getAttribute('data-line-seq') ?? Number.NaN);

/** A row's line and height as `record` takes them: none while the row has no line or no height. */
const rowSize = (row: Element, size: number) => {
  const seq = lineSeqOf(row);
  return Number.isInteger(seq) && size > 0 ? [[seq, size] as const] : [];
};

/**
 * Measured row heights by line sequence number. It also counts the lines at each height, so that a line not measured
 * yet can count the most common height: most log lines fit on one row, so a new line usually measures what it was
 * counted at, and its measurement moves no row.
 */
class LineHeights {
  private readonly bySeq = new Map<number, number>();
  private readonly linesByHeight = new Map<number, number>();
  /** The most common height, or undefined until it is worked out again. */
  private common: number | undefined;

  constructor(private firstSeq: number) {}

  get(seq: number) {
    return this.bySeq.get(seq);
  }

  commonHeight() {
    if (this.common === undefined) {
      let most = 0;
      for (const [height, lines] of this.linesByHeight) {
        if (lines > most) {
          most = lines;
          this.common = height;
        }
      }
    }
    return this.common ?? DEFAULT_ROW_HEIGHT;
  }

  set(seq: number, height: number) {
    const previous = this.bySeq.get(seq);
    if (previous === height) {
      return;
    }
    if (previous !== undefined) {
      this.uncount(previous);
    }
    this.bySeq.set(seq, height);
    const lines = (this.linesByHeight.get(height) ?? 0) + 1;
    this.linesByHeight.set(height, lines);
    if (this.common !== undefined && lines > (this.linesByHeight.get(this.common) ?? 0)) {
      this.common = height;
    }
  }

  /**
   * Lines numbered below `firstSeq` left the buffer for good. A small trim deletes their keys one by one; a trim
   * larger than the map walks the map instead.
   */
  forgetBefore(firstSeq: number) {
    const from = this.firstSeq;
    this.firstSeq = firstSeq;
    if (firstSeq - from <= this.bySeq.size) {
      for (let seq = from; seq < firstSeq; seq++) {
        this.delete(seq);
      }
      return;
    }
    for (const seq of this.bySeq.keys()) {
      if (seq < firstSeq) {
        this.delete(seq);
      }
    }
  }

  private delete(seq: number) {
    const height = this.bySeq.get(seq);
    if (height !== undefined) {
      this.bySeq.delete(seq);
      this.uncount(height);
    }
  }

  private uncount(height: number) {
    const lines = (this.linesByHeight.get(height) ?? 1) - 1;
    if (lines > 0) {
      this.linesByHeight.set(height, lines);
    } else {
      this.linesByHeight.delete(height);
    }
    if (height === this.common) {
      this.common = undefined;
    }
  }
}

/**
 * Row heights in react-window's dynamic row height protocol, kept per line sequence number, so a line keeps its
 * height when older lines leave the buffer or a filter moves it. The List measures every row it renders through
 * `observeRowElements`. The heights are mutable so that a measurement does not copy a map that can hold a height for
 * each of the buffer's lines, up to 200,000.
 *
 * A new object tells the List to rebuild its row positions, a pass over every row. A measurement asks for one only
 * when it differs from the height the List holds for that line, so a new line at the common height costs no pass
 * beyond the one its arrival already made.
 *
 * The estimate follows the common height only while the view follows the end. A changed estimate moves every line
 * not measured yet, and while the user reads above the end, those lines sit above the view and would carry its
 * content away.
 */
function useLineRowHeights(
  filteredIndexes: readonly number[],
  firstLineSeq: number,
  follow: boolean
): DynamicRowHeight {
  /** Replaced around the same mutable heights when a measurement moves a line, so the object below is rebuilt. */
  const [measured, setMeasured] = useState(() => ({ heights: new LineHeights(firstLineSeq) }));
  const { heights } = measured;
  const observerRef = useRef<ResizeObserver | null>(null);
  /** The height the committed object gives a line that is not measured yet. */
  const estimateRef = useRef(DEFAULT_ROW_HEIGHT);

  const record = useCallback(
    (measured: ReadonlyArray<readonly [number, number]>) => {
      let moved = false;
      for (const [seq, size] of measured) {
        const held = heights.get(seq) ?? estimateRef.current;
        heights.set(seq, size);
        moved ||= held !== size;
      }
      if (moved) {
        setMeasured({ heights });
      }
    },
    [heights]
  );

  const observeRowElements = useCallback(
    (elements: Element[] | NodeListOf<Element>) => {
      observerRef.current ??= new ResizeObserver(entries =>
        record(entries.flatMap(({ target, borderBoxSize }) => rowSize(target, borderBoxSize[0]?.blockSize ?? 0)))
      );
      const observer = observerRef.current;
      const rows = Array.from(elements);
      // The List can render a row and re-render it away in the same task, before the observer reports it, after the
      // browser anchored the view to the row's real height. A row seen for the first time is measured now instead.
      // While the view follows the end the browser anchors nothing, and measuring here as well as in the observer
      // makes the List rebuild its row positions more often per batch of lines.
      if (!follow) {
        record(
          rows.flatMap(row =>
            heights.get(lineSeqOf(row)) === undefined ? rowSize(row, row.getBoundingClientRect().height) : []
          )
        );
      }
      rows.forEach(row => observer.observe(row));
      return () => rows.forEach(row => observer.unobserve(row));
    },
    [follow, heights, record]
  );

  useEffect(() => () => observerRef.current?.disconnect(), []);

  useEffect(() => heights.forgetBefore(firstLineSeq), [heights, firstLineSeq]);

  const rowHeight = useMemo<DynamicRowHeight>(() => {
    const source = { filteredIndexes, firstLineSeq };
    const estimate = follow ? measured.heights.commonHeight() : estimateRef.current;
    return {
      getAverageRowHeight: () => estimate,
      getRowHeight: index => {
        const seq = lineSeqAt(index, source);
        return seq === undefined ? undefined : measured.heights.get(seq);
      },
      setRowHeight: (index, size) => {
        const seq = lineSeqAt(index, source);
        if (seq !== undefined) {
          record([[seq, size]]);
        }
      },
      observeRowElements
    };
  }, [filteredIndexes, firstLineSeq, follow, measured, observeRowElements, record]);

  useLayoutEffect(() => {
    estimateRef.current = rowHeight.getAverageRowHeight();
  }, [rowHeight]);

  return rowHeight;
}

/** The first position in `sorted` whose value is at least `value`. */
function lowerBound(sorted: readonly number[], value: number) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? Infinity) < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** How long after a scroll event this code did not cause a scroll counts as still under way: three frames. */
const SCROLL_SETTLE_MS = 50;

/**
 * Whether a key's default action scrolls the list down. Its animation can start before its first scroll event, and a
 * write in between moves the animation's target, so a key that would have reached the end stops short of it. Keys
 * that scroll up are left out: their target at the top is where a write for lines that left goes anyway.
 */
const scrollsDown = (event: KeyboardEvent) =>
  !event.ctrlKey &&
  !event.altKey &&
  (event.metaKey
    ? event.key === 'ArrowDown'
    : ['ArrowDown', 'PageDown', 'End'].includes(event.key) || (event.key === ' ' && !event.shiftKey));

/**
 * While the view does not follow the end and is at rest, keeps the line in view in place when lines leave the head
 * of the buffer: the offset goes down by the height the List gave the rows that left. That is the only time this
 * sets the offset. A filter, the end of the list clamping the offset and a scroll of the user's all move the view as
 * they do without it. For a row measured late, the browser holds the lines in view: see `rowTop`.
 *
 * The view is at rest unless a scroll event this code did not cause, or a key that scrolls the list down, came in the
 * last SCROLL_SETTLE_MS, or a press on the list or its scrollbar is held: lines that leave during a scroll, a key's animation or a held thumb are not
 * compensated here, so the scroll ends where the user sent it. The browser still holds the lines in view through
 * those when their rows stay rendered, which they do while few lines leave at once. Between this code's own writes the offset is kept unrounded,
 * so a browser that rounds every write under page zoom does not add the rounding up.
 */
function useKeepLineInPlace(
  rowHeight: DynamicRowHeight,
  filteredIndexes: readonly number[],
  firstLineSeq: number,
  follow: boolean,
  listElement: HTMLElement | null,
  onScrollMoved: (element: HTMLElement) => void
) {
  const previousRef = useRef<
    { rowHeight: DynamicRowHeight; filteredIndexes: readonly number[]; firstLineSeq: number } | undefined
  >(undefined);
  /**
   * The offset at rest: the one this code last set, unrounded, or the one a scroll of someone else's left, together
   * with the value the element reported for it. The end of the list can pull the offset back before this code reads
   * it, so lines that leave are taken off this value rather than off the one read then.
   */
  const restRef = useRef<{ reported: number; exact: number } | undefined>(undefined);
  const scrolledAtRef = useRef(Number.NEGATIVE_INFINITY);
  const pressedRef = useRef(false);

  useEffect(() => {
    restRef.current = undefined;
  }, [listElement]);

  useEffect(() => {
    const element = listElement;
    if (!element || follow) return;
    const rest = () => {
      restRef.current = { reported: element.scrollTop, exact: element.scrollTop };
      scrolledAtRef.current = Date.now();
    };
    const onScroll = () => {
      if (element.scrollTop !== restRef.current?.reported) rest();
    };
    const onKey = (event: KeyboardEvent) => {
      if (scrollsDown(event)) scrolledAtRef.current = Date.now();
    };
    const onPress = () => {
      pressedRef.current = true;
    };
    const onRelease = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      rest();
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    element.addEventListener('keydown', onKey);
    element.addEventListener('pointerdown', onPress);
    window.addEventListener('pointerup', onRelease);
    window.addEventListener('pointercancel', onRelease);
    window.addEventListener('blur', onRelease);
    return () => {
      pressedRef.current = false;
      element.removeEventListener('scroll', onScroll);
      element.removeEventListener('keydown', onKey);
      element.removeEventListener('pointerdown', onPress);
      window.removeEventListener('pointerup', onRelease);
      window.removeEventListener('pointercancel', onRelease);
      window.removeEventListener('blur', onRelease);
    };
  }, [listElement, follow]);

  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { rowHeight, filteredIndexes, firstLineSeq };
    if (follow) {
      restRef.current = undefined;
      return;
    }
    if (!listElement) return;
    restRef.current ??= { reported: listElement.scrollTop, exact: listElement.scrollTop };
    if (!previous || previous.firstLineSeq >= firstLineSeq) return;
    if (pressedRef.current || Date.now() - scrolledAtRef.current < SCROLL_SETTLE_MS) return;
    // The rows the List showed for lines that left, at the heights it gave them; the store still holds them here.
    const left = lowerBound(previous.filteredIndexes, firstLineSeq - previous.firstLineSeq);
    let height = 0;
    for (let index = 0; index < left; index++) {
      height += previous.rowHeight.getRowHeight(index) ?? previous.rowHeight.getAverageRowHeight();
    }
    if (height === 0) return;
    const exact = Math.max(0, restRef.current.exact - height);
    listElement.scrollTop = exact;
    const reported = listElement.scrollTop;
    restRef.current = { reported, exact: Math.abs(reported - exact) <= 1 ? exact : reported };
    onScrollMoved(listElement);
  }, [rowHeight, filteredIndexes, firstLineSeq, follow, listElement, onScrollMoved]);
}

/** Frames in a row with the same offset after which a native scroll counts as over. */
const SCROLL_STILL_FRAMES = 3;

/**
 * While the view does not follow the end, has the List render the rows for a native scroll's offset, such as End's or
 * a dragged scrollbar thumb's, in the frame that shows it, whenever the rendered rows no longer cover the view. The
 * List picks its rows in its scroll event and renders them a frame later. Chromium on Linux also animates End and
 * moves each frame's offset after that frame's scroll event, so the rows are checked before each paint instead, from
 * an input or a scroll until the offset has stayed still for a few frames.
 */
function useRowsInViewWhileScrolling(listElement: HTMLElement | null, followRef: React.RefObject<boolean>) {
  useEffect(() => {
    const element = listElement;
    if (!element) return;
    let frame = 0;
    let stillFrames = 0;
    let checkedTop = Number.NaN;
    const check = () => {
      frame = 0;
      if (followRef.current) return;
      const top = element.scrollTop;
      if (top === checkedTop) {
        if (++stillFrames >= SCROLL_STILL_FRAMES) return;
      } else {
        checkedTop = top;
        stillFrames = 0;
        const rows = element.querySelectorAll('[data-line-seq]');
        const first = rows[0];
        const last = rows[rows.length - 1];
        const viewport = element.getBoundingClientRect();
        if (
          first &&
          last &&
          // Under a pixel is rounding, not a band without rows.
          (first.getBoundingClientRect().top > viewport.top + 1 ||
            last.getBoundingClientRect().bottom < viewport.bottom - 1)
        ) {
          // The List reads the offset again and renders its rows now, without taking over the scroll or rendering
          // more rows than it would for that offset.
          flushSync(() => element.dispatchEvent(new Event('scroll')));
        }
      }
      frame = requestAnimationFrame(check);
    };
    const watch = (event: Event) => {
      if (!event.isTrusted || followRef.current) return;
      checkedTop = Number.NaN;
      stillFrames = 0;
      frame ||= requestAnimationFrame(check);
    };
    const starts = ['scroll', 'keydown', 'wheel', 'pointerdown'];
    starts.forEach(type => element.addEventListener(type, watch, { passive: true }));
    return () => {
      cancelAnimationFrame(frame);
      starts.forEach(type => element.removeEventListener(type, watch));
    };
  }, [listElement, followRef]);
}

/**
 * The List places each row with a transform, at the offset the heights it holds add up to. A row above the view that
 * is measured for the first time then moves every row below it, and the browser does not count a transform as a row
 * moving. So the rows go in normal flow instead, at their real heights, under a spacer as tall as the first rendered
 * row's offset, and the List's sizer leaves the flow. The browser's scroll anchoring then raises the offset by what
 * the rows above the view grew, and the lines in view stay where the user's scroll put them.
 *
 * Every row renders the spacer for its own offset, and only the list's first child shows. The offset is not a margin
 * of the row, because a row whose margin changes cannot anchor the view in that layout.
 */
const rowTop = (style: React.CSSProperties) => /translateY\((.+)\)/.exec(style.transform ?? '')?.[1];
const ROWS_TOP = 'hidden first:block [overflow-anchor:none]';
const SIZER_OUT_OF_FLOW =
  '[&>[data-react-window-sizer]]:absolute [&>[data-react-window-sizer]]:top-0 [&>[data-react-window-sizer]]:[overflow-anchor:none]';

function TailRow({ index, style, ariaAttributes, ...rowProps }: RowComponentProps<TailRowProps>) {
  const { lines, filteredIndexes, selectedIndex, onSelectIndex, colorize, t } = rowProps;
  const fullIdx = filteredIndexes[index];
  const text = fullIdx === undefined ? undefined : lines[fullIdx];
  if (fullIdx === undefined || text === undefined) {
    return null;
  }
  return (
    <>
      <div aria-hidden className={ROWS_TOP} style={{ height: rowTop(style) }} />
      <div
        role="row"
        // The List tells a row from its spacer by these.
        aria-posinset={ariaAttributes['aria-posinset']}
        aria-setsize={ariaAttributes['aria-setsize']}
        data-line-seq={lineSeqAt(index, rowProps)}
        className="cursor-pointer overflow-hidden border-b border-border/60 transition-colors hover:bg-muted/25"
        onClick={() => onSelectIndex(fullIdx)}
      >
        <RowContent text={text} colorize={colorize} selected={selectedIndex === fullIdx} t={t} />
      </div>
    </>
  );
}

export function TailList({
  lines,
  filteredIndexes,
  firstLineSeq,
  selectedIndex,
  onSelectIndex,
  colorize,
  running,
  listRef,
  onListElementChange,
  follow,
  t,
  onAtBottomChange,
  virtualListComponent
}: TailListProps) {
  const [height, setHeight] = useState(0);
  const outerRef = useRef<HTMLDivElement | null>(null);
  // react-window publishes its imperative handle before its scroll element exists, so
  // `listRef.current.element` is still null after the first commit. Keep the element in
  // state so the effects below run again once it is there.
  const [listElement, setListElement] = useState<HTMLDivElement | null>(null);
  const setVirtualListRef = useCallback(
    (api: ListImperativeAPI | null) => {
      listRef.current = api;
      setListElement(api?.element ?? null);
      onListElementChange?.(api?.element ?? null);
    },
    [listRef, onListElementChange]
  );
  const [overscanCount, setOverscanCount] = useState<number>(8);
  const overscanBaseRef = useRef<number>(8);
  const overscanLastTopRef = useRef<number>(0);
  const overscanLastTsRef = useRef<number>(0);
  const overscanDecayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overscanLastSetRef = useRef<number>(8);
  const atBottomRef = useRef<boolean | null>(null);
  const onAtBottomChangeRef = useRef(onAtBottomChange);
  // Follow state: `followRef` mirrors the prop for callbacks, `stuckRef` says the view is
  // pinned to the end, and `lastTopRef` is the scroll offset we last saw or set, so a
  // user scroll that has not dispatched its scroll event yet is not undone.
  const followRef = useRef(follow);
  const stuckRef = useRef(false);
  const lastTopRef = useRef(0);
  const prevFollowRef = useRef(false);
  const prevListElementRef = useRef<HTMLDivElement | null>(null);
  const VirtualList = virtualListComponent ?? List;

  const rowProps = useMemo<TailRowProps>(
    () => ({ lines, filteredIndexes, firstLineSeq, selectedIndex, onSelectIndex, colorize, t }),
    [lines, filteredIndexes, firstLineSeq, selectedIndex, onSelectIndex, colorize, t]
  );
  const rowHeight = useLineRowHeights(filteredIndexes, firstLineSeq, follow);
  // The scroll listeners below see the offset set for lines that left as their last one, so it does not read as a
  // fast scroll that widens the overscan, and the List picks its rows for it in this frame instead of the next.
  const onScrollMoved = useCallback((element: HTMLElement) => {
    overscanLastTopRef.current = element.scrollTop;
    lastTopRef.current = element.scrollTop;
    element.dispatchEvent(new Event('scroll'));
  }, []);
  useKeepLineInPlace(rowHeight, filteredIndexes, firstLineSeq, follow, listElement, onScrollMoved);
  useRowsInViewWhileScrolling(listElement, followRef);

  // The list takes the height the panel leaves under the toolbar. When a short, narrow panel cannot fit a wrapped
  // toolbar, the root scrolls instead and the list keeps its minimum height, so no control or row is clipped.
  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const recompute = () => setHeight(Math.max(0, Math.floor(outer.clientHeight)));
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(outer);
    return () => {
      try {
        ro.disconnect();
      } catch (e) {
        console.warn('TailList: failed to disconnect ResizeObserver', e);
      }
    };
  }, []);

  // Pin the view to the end while following. The list's total height is an estimate that
  // grows as rows are rendered and measured, so this runs again after each such change
  // instead of trusting a single scrollToRow call.
  const pinToEnd = useCallback(
    (force: boolean) => {
      const el = listElement;
      if (!el || !followRef.current) return;
      if (!force) {
        if (!stuckRef.current) return;
        const top = el.scrollTop;
        const gap = el.scrollHeight - el.clientHeight - top;
        // The user moved up and the scroll listener has not seen it yet: leave it to pause.
        if (top < lastTopRef.current - 1 && gap > AT_BOTTOM_THRESHOLD) return;
      }
      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      if (el.scrollTop !== target) el.scrollTop = target;
      lastTopRef.current = el.scrollTop;
      stuckRef.current = true;
      atBottomRef.current = true;
    },
    [listElement]
  );

  useLayoutEffect(() => {
    onAtBottomChangeRef.current = onAtBottomChange;
    followRef.current = follow;
    const started = follow && (!prevFollowRef.current || prevListElementRef.current !== listElement);
    prevFollowRef.current = follow;
    prevListElementRef.current = listElement;
    if (started) {
      // With dynamic row heights, scrollToRow keeps steering toward the row it revealed, such as
      // the selected line, until the rows settle. The List stops that on the keys a user scrolls
      // with, so End hands the scroll back to this pin before it can pull the view up again.
      listElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    }
    pinToEnd(started);
  });

  // The list renders more rows (and refines its height estimate) after each scroll.
  const onRowsRendered = useCallback(() => pinToEnd(false), [pinToEnd]);

  // Empty state when nothing matches
  const showEmpty = filteredIndexes.length === 0;

  // Detect whether the list is scrolled to the bottom and notify parent on changes. This
  // runs in the scroll event itself so a scroll up stops the pinning before the next render.
  React.useEffect(() => {
    const el = listElement;
    if (!el) return;
    const onScroll = () => {
      const top = el.scrollTop;
      const atBottom = el.scrollHeight - (top + el.clientHeight) <= AT_BOTTOM_THRESHOLD;
      stuckRef.current = atBottom;
      lastTopRef.current = top;
      if (atBottomRef.current !== atBottom) {
        atBottomRef.current = atBottom;
        onAtBottomChangeRef.current?.(atBottom);
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [listElement]);

  // Adaptive overscan based on scroll velocity
  React.useEffect(() => {
    const el = listElement;
    if (!el) return;
    const onScroll = () => {
      const now = performance.now();
      const dt = now - (overscanLastTsRef.current || now);
      const dy = Math.abs(el.scrollTop - (overscanLastTopRef.current || 0));
      if (dt > 16) {
        const v = dy / dt; // px per ms
        let next = overscanBaseRef.current;
        if (v > 2) next = 22;
        else if (v > 1) next = 14;
        else if (v > 0.4) next = 10;
        else next = overscanBaseRef.current; // idle/slow
        if (next !== overscanLastSetRef.current) {
          overscanLastSetRef.current = next;
          setOverscanCount(next);
        }
        if (overscanDecayRef.current) clearTimeout(overscanDecayRef.current);
        overscanDecayRef.current = setTimeout(() => {
          if (overscanLastSetRef.current !== overscanBaseRef.current) {
            overscanLastSetRef.current = overscanBaseRef.current;
            setOverscanCount(overscanBaseRef.current);
          }
        }, 200);
      }
      overscanLastTsRef.current = now;
      overscanLastTopRef.current = el.scrollTop;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [listElement]);

  return (
    <div ref={outerRef} className="relative min-h-[120px] flex-1 overflow-hidden font-mono text-xs text-foreground">
      {showEmpty ? (
        <p className="px-3 py-2 font-sans text-sm text-muted-foreground">
          {running ? (t.tail?.waiting ?? 'Waiting for logs…') : (t.tail?.pressStart ?? 'Press Start to tail logs.')}
        </p>
      ) : (
        <VirtualList
          className={SIZER_OUT_OF_FLOW}
          listRef={setVirtualListRef}
          // While the view follows the end, `pinToEnd` sets the offset, and an offset the browser lowered to hold a
          // line would read as the user scrolling up.
          style={{ height, width: '100%', overflowAnchor: follow ? 'none' : undefined }}
          rowCount={filteredIndexes.length}
          rowHeight={rowHeight}
          rowKey={tailRowKey}
          overscanCount={overscanCount}
          rowProps={rowProps}
          onRowsRendered={onRowsRendered}
          rowComponent={TailRow}
        />
      )}
    </div>
  );
}

function RowContent({
  text,
  colorize,
  selected,
  t
}: {
  text: string;
  colorize: boolean;
  selected: boolean;
  t: Messages;
}) {
  const commonStyle: React.CSSProperties = {
    whiteSpace: 'pre-wrap',
    // Break a line with no spaces, such as the log's category header, instead of clipping it at the
    // row's edge. The ResizeObserver above measures the taller row.
    overflowWrap: 'anywhere',
    background: selected ? SELECTED_ROW_BACKGROUND : 'transparent',
    color: selected ? 'var(--vscode-list-activeSelectionForeground, inherit)' : undefined,
    outline: selected ? '1px solid var(--vscode-contrastActiveBorder, transparent)' : 'none',
    borderLeft: selected ? '3px solid var(--vscode-focusBorder)' : '3px solid transparent',
    cursor: 'pointer'
  };

  // Token colors are chosen for the editor background, so a selected row drops them for the selection foreground.
  if (!colorize || selected) {
    return (
      <div style={commonStyle} className="px-3 py-1.5 text-xs leading-relaxed">
        {decodeLogLine(text)}
      </div>
    );
  }

  const parsed = parseApexLine(text);
  const cat = parsed.category;
  const catSty = categoryStyle(cat, text);
  const lineFallback = apexLineStyle(text, colorize);

  if (!parsed.time && !cat) {
    const segs = highlightContent(decodeLogLine(text), contentHighlightRules);
    return (
      <div
        style={{
          ...commonStyle,
          ...lineFallback,
          background: lineFallback.background || 'transparent'
        }}
        className="px-3 py-1.5 text-xs leading-relaxed"
      >
        {segs.map((s, j) => (
          <span key={j} style={s.style}>
            {s.text}
          </span>
        ))}
      </div>
    );
  }

  return (
    <div style={commonStyle} className="px-3 py-1.5 text-xs leading-relaxed">
      {parsed.time && (
        <>
          <span style={timeStyle}>{parsed.time}</span>
          {parsed.nanos && (
            <>
              <span style={timeStyle}> ({parsed.nanos})</span>
            </>
          )}
          <span style={sepStyle}> | </span>
        </>
      )}
      {cat && (
        <>
          <span style={catSty}>{cat}</span>
          {parsed.tokens.length > 0 && <span style={sepStyle}> | </span>}
        </>
      )}
      {cat && cat.toUpperCase().includes('USER_DEBUG') && parsed.debugMessage ? (
        <>
          <span style={{ opacity: 0.6 }}>[{t.tail?.debugTag ?? 'debug'}]</span>
          <span style={sepStyle}> | </span>
          {highlightContent(parsed.debugMessage, contentHighlightRules).map((s, j) => (
            <span key={j} style={s.style ?? debugMsgStyle}>
              {s.text}
            </span>
          ))}
        </>
      ) : (
        highlightContent(parsed.tokens.join('|'), contentHighlightRules).map((s, j) => (
          <span key={j} style={s.style}>
            {s.text}
          </span>
        ))
      )}
    </div>
  );
}
