import React from 'react';
import { Workflow } from 'lucide-react';
import { fillTemplate } from '../../utils/customLogs/format';
import { Button } from '../ui/button';
import { countTransactions, type CycleEntry } from './cycle';
import type { Words } from './words';

export function CycleToggle({
  buttonRef,
  words,
  cycle,
  missing,
  open,
  onToggle
}: {
  buttonRef: React.Ref<HTMLButtonElement>;
  words: Words;
  cycle: CycleEntry;
  missing: number;
  open: boolean;
  onToggle: () => void;
}) {
  const t = words.t.cycle;
  return (
    <Button ref={buttonRef} variant="outline" size="sm" aria-expanded={open} title={t.label} onClick={onToggle}>
      <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
      {[
        fillTemplate(t.toggle, { count: words.whole(countTransactions(cycle)) }),
        missing > 0 && fillTemplate(t.missingShort, { count: words.whole(missing) })
      ]
        .filter(Boolean)
        .join(' · ')}
    </Button>
  );
}
