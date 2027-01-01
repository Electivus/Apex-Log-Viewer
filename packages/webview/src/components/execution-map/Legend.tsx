import React from 'react';
import type { Lens, Transaction } from '@alv/core/executionMap';
import { fillTemplate } from '../../utils/customLogs/format';
import { toneOf, usageOf } from './measure';
import type { Words } from './words';

export function Legend({
  words,
  transaction,
  account,
  lens,
  edges = false
}: {
  words: Words;
  transaction: Transaction;
  account: number;
  lens: Lens;
  edges?: boolean;
}) {
  const t = words.t.legend;
  return (
    <p
      className={`em-${toneOf(usageOf(transaction, account, lens))} m-0 flex h-4 min-w-0 flex-1 flex-wrap items-center gap-x-4 overflow-hidden text-xs text-muted-foreground`}
    >
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="em-logged h-2 w-4" />
        {t.logged}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="em-inferred h-2 w-4" />
        {t.inferred}
      </span>
      {edges ? <span>{fillTemplate(t.edge, { lens: words.metric(lens, transaction.accounts[account]!) })}</span> : null}
    </p>
  );
}
