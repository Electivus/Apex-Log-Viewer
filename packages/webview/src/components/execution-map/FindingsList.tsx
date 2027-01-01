import React from 'react';
import { AlertOctagon, AlertTriangle, Info, type LucideIcon } from 'lucide-react';
import type { Finding, Severity, Transaction } from '@alv/core/executionMap';
import { findingText, type FindingTarget } from './findingText';
import type { Words } from './words';

const SEVERITY: Readonly<Record<Severity, { icon: LucideIcon; className: string }>> = {
  high: { icon: AlertOctagon, className: 'log-sev-error log-sev-icon' },
  mid: { icon: AlertTriangle, className: 'log-sev-warning log-sev-icon' },
  info: { icon: Info, className: 'text-muted-foreground' }
};

export function FindingsList({
  words,
  transaction,
  findings,
  onChoose
}: {
  words: Words;
  transaction: Transaction;
  findings: readonly Finding[];
  onChoose: (target: FindingTarget) => void;
}) {
  const t = words.t.findings;
  return (
    <section>
      <h2 tabIndex={-1} className="em-focus m-0 pb-1 text-[13px] font-semibold">
        {t.title}
      </h2>
      {findings.length === 0 ? <p className="m-0 text-muted-foreground">{t.none}</p> : null}
      <ol className="m-0 list-none p-0">
        {findings.map((finding, index) => {
          const { title, body, query, target } = findingText(finding, transaction, words);
          const { icon: Icon, className } = SEVERITY[finding.severity];
          const content = (
            <>
              <Icon
                className={`${className} mt-0.5 h-3.5 w-3.5 shrink-0`}
                role="img"
                aria-label={t.severity[finding.severity]}
              />
              <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="font-semibold leading-tight">{title}</span>
                <span className="text-xs text-muted-foreground">{body}</span>
                {query ? <code className="line-clamp-2 whitespace-pre-wrap font-mono text-[11px]">{query}</code> : null}
              </span>
            </>
          );
          return (
            <li key={index} className="border-b border-border/60 last:border-b-0">
              {target ? (
                <button
                  type="button"
                  className="em-row em-focus flex w-full gap-2 py-2 text-left"
                  onClick={() => onChoose(target)}
                >
                  {content}
                </button>
              ) : (
                <div className="flex gap-2 py-2">{content}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
