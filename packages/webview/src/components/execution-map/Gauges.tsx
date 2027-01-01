import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { LENSES, type Lens, type Transaction } from '@alv/core/executionMap';
import { fillTemplate } from '../../utils/customLogs/format';
import { accountChoices, shareOfLimit, toneOf, usageOf } from './measure';
import { Meter } from './Meter';
import { Segments } from './Segments';
import type { Words } from './words';

type GaugesProps = {
  words: Words;
  transaction: Transaction;
  account: number;
  lens: Lens;
  compact: boolean;
  onAccountChange: (account: number) => void;
  onLensChange: (lens: Lens) => void;
};

export function Gauges(props: GaugesProps) {
  const { words, transaction, account, lens, compact, onAccountChange, onLensChange } = props;
  const t = words.t.gauges;
  const accounts = accountChoices(transaction, account);
  const whose =
    accounts.length > 1 ? (
      <div className="flex flex-wrap items-center gap-2 px-2 py-0.5">
        <span className="text-xs text-muted-foreground">{t.whose}</span>
        <Segments
          label={t.whose}
          value={account}
          onChange={onAccountChange}
          options={accounts.map(index => {
            const { name } = transaction.accounts[index]!;
            return { value: index, label: name === null ? t.org : fillTemplate(t.package, { name }) };
          })}
        />
      </div>
    ) : null;
  if (compact) {
    return (
      <section className="flex shrink-0 flex-wrap border-b border-border">
        {whose}
        <div role="group" aria-label={t.label} className="flex min-w-0 flex-auto flex-wrap">
          {LENSES.map(option => {
            const usage = usageOf(transaction, account, option);
            const tone = toneOf(usage);
            const share = shareOfLimit(usage);
            const limit =
              usage.limit !== null
                ? `${words.whole(usage.used)} ${fillTemplate(t.of, { limit: words.whole(usage.limit) })}${usage.limit ? ` · ${words.share(share)}` : ''}`
                : option === 'time'
                  ? t.duration
                  : t.noLimit;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={option === lens}
                title={`${option === 'time' ? words.t.metrics.time : words.t.longMetrics[option]}: ${limit}`}
                className={`em-choice em-focus em-${tone} flex flex-auto flex-col border-r border-r-border px-2 pt-0.5 text-left last:border-r-0`}
                onClick={() => onLensChange(option)}
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-xs tabular-nums">
                  <span className="text-muted-foreground">{words.t.metrics[option]}</span>
                  <span className="text-[13px] font-semibold">{words.amount(option, usage.used)}</span>
                  {tone === 'ok' ? null : (
                    <AlertTriangle className="h-3 w-3 shrink-0 text-[color:var(--tone)]" aria-hidden="true" />
                  )}
                </span>
                {usage.limit ? <Meter logged={share} className="h-[3px] w-full" /> : null}
              </button>
            );
          })}
        </div>
      </section>
    );
  }
  return (
    <section className="shrink-0 border-b border-border">
      {whose ? <div className="border-b border-border px-1 py-0.5">{whose}</div> : null}
      <div role="group" aria-label={t.label} className="grid grid-cols-7">
        {LENSES.map(option => {
          const usage = usageOf(transaction, account, option);
          const tone = toneOf(usage);
          const share = shareOfLimit(usage);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={option === lens}
              title={option === 'time' ? undefined : words.t.longMetrics[option]}
              className={`em-choice em-focus em-${tone} flex min-w-0 flex-col gap-0.5 border-r border-r-border px-3 py-1.5 text-left last:border-r-0`}
              onClick={() => onLensChange(option)}
            >
              <span className="truncate text-xs text-muted-foreground">{words.t.metrics[option]}</span>
              <span className="flex items-center gap-1 text-[17px] font-semibold leading-tight tabular-nums">
                {words.amount(option, usage.used)}
                {tone === 'ok' ? null : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[color:var(--tone)]" aria-hidden="true" />
                )}
              </span>
              <span className="flex h-4 flex-wrap gap-x-1 overflow-hidden text-xs leading-4 tabular-nums text-muted-foreground">
                {usage.limit !== null ? (
                  <>
                    <span className="truncate">{fillTemplate(t.of, { limit: words.whole(usage.limit) })}</span>
                    {usage.limit ? <span>{`· ${words.share(share)}`}</span> : null}
                  </>
                ) : (
                  <span className="truncate">{option === 'time' ? t.duration : t.noLimit}</span>
                )}
              </span>
              {usage.limit ? <Meter logged={share} className="mt-0.5 h-1" /> : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
