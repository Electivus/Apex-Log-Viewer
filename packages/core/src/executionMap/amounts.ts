import type { Amounts, Lens } from './contracts.js';

export type Sum = Record<Lens, number>;

export function noAmounts(): Sum {
  return { soql: 0, rows: 0, dml: 0, dmlRows: 0, cpu: 0, callouts: 0, time: 0 };
}

export function addTo(sum: Sum, more: Amounts): void {
  sum.soql += more.soql;
  sum.rows += more.rows;
  sum.dml += more.dml;
  sum.dmlRows += more.dmlRows;
  sum.cpu += more.cpu;
  sum.callouts += more.callouts;
  sum.time += more.time;
}
