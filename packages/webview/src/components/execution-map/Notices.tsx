import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Transaction } from '@alv/core/executionMap';
import { cn } from '../../lib/utils';
import { noticesOf } from './noticeText';
import type { Words } from './words';

type NoticesProps = { words: Words; transaction: Transaction; compact?: boolean };

export function Notices({ words, transaction, compact = false }: NoticesProps) {
  const notices = noticesOf(transaction, words.t.notices);
  if (!notices.length) {
    return null;
  }
  return (
    <ul
      aria-label={words.t.notices.label}
      className={cn(
        'm-0 flex shrink-0 list-none border-b border-border text-xs',
        compact ? 'flex-wrap gap-x-3 px-2 leading-[18px]' : 'flex-col gap-0.5 px-3 py-1.5'
      )}
    >
      {notices.map(({ short, text }) => (
        <li key={text} title={compact ? text : undefined} className="log-sev-warning flex items-start gap-1.5">
          <AlertTriangle className="log-sev-icon mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {compact ? short : text}
        </li>
      ))}
    </ul>
  );
}
