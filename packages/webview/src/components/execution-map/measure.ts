import { METRICS, type Account, type Lens, type Metric, type Transaction, type Usage } from '@alv/core/executionMap';

export type Tone = 'ok' | 'warn' | 'bad';

export function usageOf(transaction: Transaction, account: number, lens: Lens): Usage {
  return lens === 'time' ? { used: transaction.duration, limit: null } : transaction.accounts[account]!.limits[lens];
}

export const shareOfLimit = ({ used, limit }: Usage) => (limit ? used / limit : 0);

export function toneOf(usage: Usage): Tone {
  const share = shareOfLimit(usage);
  return share >= 0.9 ? 'bad' : share >= 0.6 ? 'warn' : 'ok';
}

export const shareOfUse = (value: number, used: number) => (used > 0 ? Math.min(1, value / used) : 0);

export function accountChoices(transaction: Transaction, chosen: number): number[] {
  const usesOwn = ({ limits }: Account) => METRICS.some(metric => metric !== 'cpu' && limits[metric].used > 0);
  return transaction.accounts.flatMap((account, index) =>
    index === 0 || index === chosen || usesOwn(account) ? [index] : []
  );
}

export type WorstLimit = Readonly<{ account: Account; metric: Metric; used: number; limit: number }>;

export function worstLimit(transaction: Transaction): WorstLimit | null {
  let worst: WorstLimit | null = null;
  for (const account of transaction.accounts) {
    for (const metric of METRICS) {
      const { used, limit } = account.limits[metric];
      if (limit && (!worst || used / limit > worst.used / worst.limit)) {
        worst = { account, metric, used, limit };
      }
    }
  }
  return worst;
}
