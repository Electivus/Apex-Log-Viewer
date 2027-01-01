import type {
  Dispatch,
  DispatchKind,
  EntryKind,
  PlacedTransaction,
  Transaction,
  TransactionLink
} from '@alv/core/executionMap';
import type { ExecutionMapLog } from '@alv/protocol/executionMapMessages';

export type ReadLog = Readonly<{ log: ExecutionMapLog; transaction: Transaction }>;

export type CycleEntry = ReadLog &
  Readonly<{
    entry: EntryKind;
    offset: number;
    launched: Omit<NonNullable<TransactionLink['launcher']>, 'transaction'> | null;
    children: readonly CycleEntry[];
  }>;

type LinkTransactions = (transactions: readonly PlacedTransaction[]) => TransactionLink[];

export function buildCycle(
  opened: ReadLog,
  nearby: readonly ReadLog[],
  linkTransactions: LinkTransactions
): CycleEntry {
  const placed = [opened, ...nearby].flatMap(read =>
    read.log.startedAt === null ? [] : [{ ...read, startedAt: read.log.startedAt }]
  );
  const openedAt = placed.findIndex(({ log }) => log === opened.log);
  if (openedAt < 0) {
    return { ...opened, entry: opened.transaction.entry, offset: 0, launched: null, children: [] };
  }
  const links = new Map(
    linkTransactions(placed.map(({ transaction, startedAt }) => ({ transaction, startedAt }))).map(link => [
      link.transaction,
      link
    ])
  );
  let root = openedAt;
  for (let up = links.get(root)?.launcher; up; up = links.get(root)?.launcher) {
    root = up.transaction;
  }
  const entryOf = (index: number): CycleEntry => {
    const { log, transaction, startedAt } = placed[index]!;
    const link = links.get(index);
    const launcher = link?.launcher;
    return {
      log,
      transaction,
      entry: link?.entry ?? transaction.entry,
      offset: startedAt - placed[root]!.startedAt,
      launched: launcher
        ? { dispatch: launcher.dispatch, matchedBy: launcher.matchedBy, othersFit: launcher.othersFit }
        : null,
      children: [...links.values()]
        .filter(({ launcher }) => launcher?.transaction === index)
        .map(child => entryOf(child.transaction))
    };
  };
  return entryOf(root);
}

export const countTransactions = ({ children }: CycleEntry): number =>
  children.reduce((count, child) => count + countTransactions(child), 1);

/** The core links a log to the launch of these only. */
export const isLinkable = (kind: DispatchKind) => kind !== 'batch' && kind !== 'scheduled';

/** A launch that a transaction can have come from: not one that an error took back. */
const canHaveStarted = ({ kind, takenBack }: Dispatch) => isLinkable(kind) && !takenBack;

export const missingLaunches = ({ transaction, children }: CycleEntry): number =>
  children.reduce(
    (count, child) => count + missingLaunches(child),
    transaction.dispatches.filter(
      (dispatch, index) => canHaveStarted(dispatch) && !children.some(({ launched }) => launched?.dispatch === index)
    ).length
  );

export function findInCycle(entry: CycleEntry, logId: string): CycleEntry | undefined {
  if (entry.log.logId === logId) {
    return entry;
  }
  for (const child of entry.children) {
    const found = findInCycle(child, logId);
    if (found) {
      return found;
    }
  }
  return undefined;
}
