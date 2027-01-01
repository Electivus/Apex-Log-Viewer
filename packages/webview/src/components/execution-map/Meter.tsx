import React from 'react';
import { cn } from '../../lib/utils';

export function Meter({ logged, inferred = 0, className }: { logged: number; inferred?: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('em-meter', className)}>
      <span className="em-logged" style={{ width: `${100 * Math.min(1, logged)}%` }} />
      {inferred > 0 ? <span className="em-inferred" style={{ width: `${100 * inferred}%` }} /> : null}
    </span>
  );
}
