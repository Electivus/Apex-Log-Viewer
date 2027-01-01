import { ORG } from './accounts.js';
import type {
  Dispatch,
  DispatchKind,
  EntryKind,
  PlacedTransaction,
  Transaction,
  TransactionLink
} from './contracts.js';

/**
 * How long before its launch a transaction can seem to start, in milliseconds. A log rounds the time it starts down to the
 * second, and the one of the launcher can have lost nothing.
 */
const CLOCK_ERROR = 1000;
/**
 * How long most jobs take to start, in milliseconds. An older launch can well be of a transaction whose log is missing, so
 * it needs a name, and the link is in doubt.
 */
const USUAL_WAIT = 30_000;
/** How long a launch waits for a transaction that it names: as far apart as the logs that the page gets. */
const LONGEST_WAIT = 600_000;

type Launcher = NonNullable<TransactionLink['launcher']>;
type Launch = Omit<Launcher, 'othersFit'> & Readonly<{ ready: number; late: boolean }>;
type Launches = Map<number, Launch>;

/**
 * Any log can be missing, so a transaction takes the launch that was ready last before it. One that names it comes first,
 * unless it is late and another launcher made an object of the class. Transactions of different users
 * are never linked by a job.
 */
export function linkTransactions(transactions: readonly PlacedTransaction[]): TransactionLink[] {
  const order = transactions
    .map((_, place) => place)
    .sort((a, b) => {
      const [x, y] = [transactions[a]!, transactions[b]!];
      return x.startedAt - y.startedAt || y.transaction.duration - x.transaction.duration;
    });
  const launches: Launches = new Map();
  const unsure = new Set<number>();
  const alike = new Map<string, number[]>();
  for (const place of order) {
    const { transaction } = transactions[place]!;
    const kind = launchedBy(transaction.entry);
    const found = kind && findLaunch(transactions, order, place, kind, launches);
    if (found) {
      const { launch, othersFit } = found;
      launches.set(place, launch);
      if (othersFit) {
        unsure.add(place);
      }
      const named = transactions[launch.transaction]!.transaction.dispatches[launch.dispatch]!.name;
      const name = named ?? launchedNames(transaction, kind)[0];
      const group = JSON.stringify([
        kind,
        name,
        transaction.userId,
        launch.matchedBy,
        launch.late,
        receiver(transaction, kind)
      ]);
      const before = alike.get(group) ?? [];
      alike.set(group, before);
      putInOrder(launches, before, place);
      before.push(place);
    }
  }
  return order.map((place): TransactionLink => {
    const { entry } = transactions[place]!.transaction;
    const launch = launches.get(place);
    if (!launch) {
      return { transaction: place, entry, launcher: null };
    }
    const { transaction, dispatch, matchedBy } = launch;
    return {
      transaction: place,
      entry: matchedBy === 'name' ? launchedBy(entry)! : entry,
      launcher: { transaction, dispatch, matchedBy, othersFit: unsure.has(place) }
    };
  });
}

function putInOrder(launches: Launches, before: readonly number[], place: number): void {
  for (const earlier of before) {
    const [theirs, own] = [launches.get(earlier)!, launches.get(place)!];
    if (theirs.ready <= own.ready) {
      continue;
    }
    launches.set(earlier, own).set(place, theirs);
    if (comesFromItself(launches, earlier) || comesFromItself(launches, place)) {
      launches.set(earlier, theirs).set(place, own);
    }
  }
}

function launchedBy(entry: EntryKind): DispatchKind | null {
  switch (entry) {
    case 'job':
      return 'queueable';
    case 'queueable':
    case 'future':
      return entry;
    case 'event':
    case 'trigger':
      return 'event';
    default:
      return null;
  }
}

function comesFrom(launches: Launches, place: number, ancestor: number): boolean {
  const seen = new Set<number>();
  for (let at: number | undefined = place; at !== undefined && !seen.has(at); at = launches.get(at)?.transaction) {
    if (at === ancestor) {
      return true;
    }
    seen.add(at);
  }
  return false;
}

function comesFromItself(launches: Launches, place: number): boolean {
  return comesFrom(launches, launches.get(place)!.transaction, place);
}

function findLaunch(
  transactions: readonly PlacedTransaction[],
  order: readonly number[],
  launched: number,
  kind: DispatchKind,
  launches: Launches
): { launch: Launch; othersFit: boolean } | null {
  const { transaction, startedAt } = transactions[launched]!;
  const names = launchedNames(transaction, kind);
  const isOurs = (name: string | null) => name !== null && names.includes(name);
  const taken = new Set(
    Array.from(launches, ([place, launch]) => key(launch, receiver(transactions[place]!.transaction, kind)))
  );
  const best: (Launch | undefined)[] = [];
  const fits = new Set<number>();
  const listener = receiver(transaction, kind);
  for (const place of order) {
    const from = transactions[place]!;
    if ((kind !== 'event' && ranAsAnother(from.transaction, transaction)) || comesFrom(launches, place, launched)) {
      continue;
    }
    const madeIt =
      kind === 'queueable' &&
      from.transaction.nodes.some(node => isOurs(node.name)) &&
      !from.transaction.dispatches.some(({ kind: of, name }) => (of === 'batch' || of === 'scheduled') && isOurs(name));
    from.transaction.dispatches.forEach((dispatch, at) => {
      const ready = readyAt(from, dispatch);
      const isInTime = ready < startedAt + CLOCK_ERROR && startedAt - ready <= LONGEST_WAIT;
      const late = startedAt - ready > USUAL_WAIT;
      if (dispatch.kind !== kind || dispatch.takenBack || !isInTime) {
        return;
      }
      const isNamed = isOurs(dispatch.name);
      // A log that does not say what the job is can be of a batch, which time alone would give the launch of another job.
      const canGoByTime = !late && (transaction.entry !== 'job' || madeIt);
      if (!isNamed && !(canGoByTime && canBeUnnamed(dispatch, from.transaction, names[0]))) {
        return;
      }
      if (!late) {
        fits.add(place);
      }
      const rank = isNamed ? (late ? 2 : 0) : madeIt ? 1 : 3;
      const launch: Launch = { transaction: place, dispatch: at, matchedBy: isNamed ? 'name' : 'time', ready, late };
      if (!taken.has(key(launch, listener)) && ready > (best[rank]?.ready ?? -Infinity)) {
        best[rank] = launch;
      }
    });
  }
  const launch = best.find(found => found !== undefined);
  return launch ? { launch, othersFit: launch.late || fits.size > 1 } : null;
}

function key({ transaction, dispatch }: Pick<Launch, 'transaction' | 'dispatch'>, receiver: string | null): string {
  return JSON.stringify([transaction, dispatch, receiver]);
}

/** A launch starts one job, and an event starts each trigger that listens to it once. */
function receiver({ title }: Transaction, kind: DispatchKind): string | null {
  return kind === 'event' ? title : null;
}

/** A job starts after its launcher ends, and an event can be published at once. */
function readyAt({ transaction, startedAt }: PlacedTransaction, { kind, at }: Dispatch): number {
  return startedAt + (kind === 'event' ? (at - transaction.spans[0]!.start) / 1e6 : transaction.duration);
}

/** A package puts only its own jobs in the queue, and their names start with its namespace. */
function canBeUnnamed({ kind, name, account }: Dispatch, { accounts }: Transaction, launched: string): boolean {
  return name === null && (kind !== 'queueable' || account === ORG || accounts[account]!.name === launched);
}

/** What a launch can call the transaction: its class with no inner one, which in a package follows the namespace. */
function launchedNames({ receivedEvent, title }: Transaction, kind: DispatchKind): [string, ...string[]] {
  if (kind === 'event') {
    return [receivedEvent ?? ''];
  }
  const [first = '', second] = (title ?? '').split('.');
  return second === undefined ? [first] : [first, `${first}.${second}`];
}

/** A job runs as the user who launched it. */
function ranAsAnother(a: Transaction, b: Transaction): boolean {
  return a.userId !== null && b.userId !== null && a.userId !== b.userId;
}
