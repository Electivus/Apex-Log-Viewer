import type { DispatchKind, ExecutionMap, Transaction } from '@alv/core/executionMap';
import type { CycleEntry } from './cycle';
import type { Words } from './words';

export type Launch = Readonly<{
  id: string;
  from: number;
  kind: DispatchKind;
  name: string | null;
  count: number;
  takenBack: boolean;
  launched: CycleEntry | null;
}>;

export const launchName = ({ name, kind }: Launch, { t }: Words): string =>
  name ?? (kind === 'future' ? t.map.unnamedFuture : t.map.unnamedJob);

export function buildLaunches(transaction: Transaction, map: ExecutionMap, children: readonly CycleEntry[]): Launch[] {
  const launches = new Map<string, Launch>();
  transaction.dispatches.forEach((dispatch, index) => {
    const from = map.cardOf[dispatch.span]!;
    // Each trigger that listens to an event runs in a transaction of its own.
    const started = children.filter(child => child.launched?.dispatch === index);
    for (const launched of started.length ? started : [null]) {
      const id = JSON.stringify([
        'launch',
        from,
        dispatch.kind,
        dispatch.name,
        dispatch.takenBack,
        launched?.log.logId ?? null
      ]);
      launches.set(id, {
        id,
        from,
        kind: dispatch.kind,
        name: launched?.transaction.title ?? dispatch.name,
        count: (launches.get(id)?.count ?? 0) + 1,
        takenBack: dispatch.takenBack,
        launched
      });
    }
  });
  return [...launches.values()];
}
