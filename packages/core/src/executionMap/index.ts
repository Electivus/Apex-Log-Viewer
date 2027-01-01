import { analyzeLog } from './analyze.js';
import type { Transaction } from './contracts.js';
import { readLog } from './logReader.js';
import { toTransaction } from './transaction.js';

export * from './contracts.js';
export { cardDetails } from './cardDetails.js';
export { findFindings } from './findings.js';
export { linkTransactions } from './link.js';
export { buildMap } from './map.js';
export { buildSteps } from './steps.js';

/** Throws when `source` is not an Apex log. */
export function readTransaction(source: string): Transaction {
  const log = readLog(source);
  if (log.eventCount === 0) {
    throw new Error('The text has no event of an Apex log.');
  }
  return toTransaction(log, analyzeLog(log));
}
