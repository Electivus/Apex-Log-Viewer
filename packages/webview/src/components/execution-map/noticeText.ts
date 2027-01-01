import { METRICS, type Transaction } from '@alv/core/executionMap';
import type { ExecutionMapMessages, Notice } from '../../i18n/executionMap';
import { fillTemplate } from '../../utils/customLogs/format';

const BELOW_FINE = new Set(['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG']);

export function noticesOf({ truncated, levels, accounts }: Transaction, t: ExecutionMapMessages['notices']): Notice[] {
  const at = ({ short, text }: Notice, level: string): Notice => ({
    short: fillTemplate(short, { level }),
    text: fillTemplate(text, { level })
  });
  const { APEX_CODE: code = '', SYSTEM: system = '' } = levels;
  return [
    truncated && t.truncated,
    BELOW_FINE.has(code) && at(t.noMethods, code),
    BELOW_FINE.has(system) && at(t.noEnqueue, system),
    accounts.every(({ limits }) => METRICS.every(metric => limits[metric].limit === null)) && t.noLimits
  ].filter(notice => notice !== false);
}
