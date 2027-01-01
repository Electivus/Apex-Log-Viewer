import React, { useEffect, useRef } from 'react';
import { AlertOctagon, CircleHelp, Clock, CloudDownload, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { fillTemplate } from '../../utils/customLogs/format';
import { Button } from '../ui/button';
import type { CycleEntry } from './cycle';
import { Name } from './Name';
import { toneOf, worstLimit } from './measure';
import { Meter } from './Meter';
import type { NearbyProgress } from './useExecutionMapLogs';
import type { Words } from './words';

type CycleTreeProps = {
  words: Words;
  cycle: CycleEntry;
  openedLogId: string;
  shownLogId: string;
  progress: NearbyProgress | null;
  omitted: number;
  missing: number;
  download: Download;
  onShow: (logId: string) => void;
  onClose: (() => void) | null;
};

export type Download = Readonly<{ state: 'none' | 'offered' | 'asked'; ask: () => void }>;

function CycleItem({
  words,
  entry,
  openedLogId,
  shownLogId,
  onShow
}: Pick<CycleTreeProps, 'words' | 'openedLogId' | 'shownLogId' | 'onShow'> & { entry: CycleEntry }) {
  const t = words.t.cycle;
  const { log, transaction, launched, offset, children } = entry;
  const worst = worstLimit(transaction);
  const isShown = log.logId === shownLogId;
  return (
    <li>
      <button
        type="button"
        aria-current={isShown}
        className={cn(
          `em-row em-focus em-${worst ? toneOf(worst) : 'ok'} flex w-full flex-col gap-1 px-2 py-1.5 text-left`,
          isShown && 'em-row-selected'
        )}
        onClick={() => onShow(log.logId)}
      >
        <span className="flex justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">
            {words.t.entries[transaction.entry]}
            {log.logId === openedLogId ? ` · ${t.opened}` : ''}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
            {launched?.othersFit ? (
              <span className="inline-flex" title={t.othersFit}>
                <CircleHelp className="h-3 w-3" aria-hidden="true" />
                <span className="sr-only">{t.othersFit}</span>
              </span>
            ) : null}
            {offset ? `+${words.milliseconds(offset)}` : t.start}
          </span>
        </span>
        <span className="font-semibold leading-tight [overflow-wrap:anywhere]">
          <Name text={words.title(transaction)} />
        </span>
        {worst ? <Meter logged={worst.used / worst.limit} className="h-1" /> : null}
        <span className="flex flex-wrap justify-between gap-x-2 text-xs tabular-nums text-muted-foreground">
          <span>
            {worst
              ? fillTemplate(t.of, {
                  metric: words.metric(worst.metric, worst.account),
                  used: words.whole(worst.used),
                  limit: words.whole(worst.limit)
                })
              : t.noLimits}
          </span>
          {transaction.errors.length ? (
            <span className="em-error inline-flex items-center gap-1">
              <AlertOctagon className="h-3 w-3" aria-hidden="true" />
              {words.errors(transaction.errors.length)}
            </span>
          ) : (
            <span>{words.milliseconds(transaction.duration)}</span>
          )}
        </span>
        {launched?.matchedBy === 'time' ? (
          <span className="inline-flex items-center gap-1 text-xs" title={t.byTimeTitle}>
            <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
            {t.byTime}
          </span>
        ) : null}
      </button>
      {children.length ? (
        <ul className="m-0 ml-3 list-none border-l border-border p-0">
          {children.map(child => (
            <CycleItem
              key={child.log.logId}
              words={words}
              entry={child}
              openedLogId={openedLogId}
              shownLogId={shownLogId}
              onShow={onShow}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function CycleTree(props: CycleTreeProps) {
  const { words, cycle, openedLogId, shownLogId, progress, omitted, missing, download, onShow, onClose } = props;
  const t = words.t.cycle;
  const closeRef = useRef<HTMLButtonElement>(null);
  const overView = onClose !== null;
  useEffect(() => {
    if (overView) {
      closeRef.current?.focus();
    }
  }, [overView]);
  const notes = [
    !progress && t.searching,
    progress !== null &&
      progress.done < progress.total &&
      fillTemplate(t.reading, { done: words.whole(progress.done), total: words.whole(progress.total) }),
    progress !== null && progress.failed > 0 && words.plural(t.failed, progress.failed),
    omitted > 0 && words.plural(t.omitted, omitted)
  ].filter(note => note !== false);
  return (
    <nav
      aria-label={t.label}
      onKeyDown={event => {
        if (onClose && event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className={cn(
        'relative w-[13.5rem] shrink-0 overflow-auto [contain:size] border-r border-border bg-background py-2',
        onClose && 'absolute inset-y-0 left-0 z-20 w-64 max-w-[85%] shadow-lg'
      )}
    >
      <div className="flex items-center justify-between px-2 pb-1">
        <h2 className="m-0 text-[13px] font-semibold">{t.label}</h2>
        {onClose ? (
          <Button ref={closeRef} variant="ghost" size="icon" aria-label={t.close} title={t.close} onClick={onClose}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <ul className="m-0 list-none p-0">
        <CycleItem words={words} entry={cycle} openedLogId={openedLogId} shownLogId={shownLogId} onShow={onShow} />
      </ul>
      <div role="status" className="px-2 pt-2 text-xs text-muted-foreground">
        {notes.map(note => (
          <p key={note} className="m-0 pb-1">
            {note}
          </p>
        ))}
      </div>
      {missing > 0 || download.state !== 'none' ? (
        <div className="flex flex-col items-start gap-1.5 px-2 pt-1 text-xs">
          {missing > 0 ? <p className="m-0">{words.plural(t.missing, missing)}</p> : null}
          {download.state === 'none' ? null : (
            <Button
              variant={missing > 0 ? 'default' : 'outline'}
              size="sm"
              className="h-auto whitespace-normal py-1 text-left"
              disabled={download.state === 'asked'}
              onClick={download.ask}
            >
              <CloudDownload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {download.state === 'asked' ? t.downloading : t.download}
            </Button>
          )}
        </div>
      ) : null}
    </nav>
  );
}
