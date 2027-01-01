/**
 * What one Apex log says a transaction did, and the views a surface draws from it.
 *
 * This module and everything it imports run in a browser: no Node API, no VS Code, no text for a person to read. A name the
 * log does not give is `null`, and the surface that draws it picks the words.
 *
 * A node is a component: a class, a trigger, a flow, an object. A span is one visit to it. Nodes, spans, accounts, errors
 * and dispatches are named by their place in the lists of the transaction.
 */

export type NodeKind =
  | 'entry'
  | 'object'
  | 'ip'
  | 'callout'
  | 'package'
  | 'apex'
  | 'flow'
  | 'trigger'
  | 'validation'
  | 'workflow'
  | 'platform'
  | 'page';

/** `job`: a class that the platform ran by itself, in a log that does not say as what: a queueable, a batch or a schedule. */
export type EntryKind =
  | 'apex'
  | 'rest'
  | 'future'
  | 'job'
  | 'queueable'
  | 'batch'
  | 'scheduled'
  | 'event'
  | 'trigger'
  | 'anonymous'
  | 'flow'
  | 'page';

export const METRICS = ['soql', 'rows', 'dml', 'dmlRows', 'cpu', 'callouts', 'future', 'queue'] as const;
export type Metric = (typeof METRICS)[number];

/** What the views can measure. `time` is the clock, which has no limit. */
export const LENSES = ['soql', 'rows', 'dml', 'dmlRows', 'cpu', 'callouts', 'time'] as const;
export type Lens = (typeof LENSES)[number];

export type PerMetric<T> = Readonly<Record<Metric, T>>;
/** One amount for each lens. `cpu` and `time` are milliseconds. */
export type Amounts = Readonly<Record<Lens, number>>;

/** `limit` is `null` when the log states no ceiling. */
export type Usage = Readonly<{ used: number; limit: number | null }>;

/** `logged + inferred - over = stated`: where the total of a metric comes from. */
export type Reconciliation = Readonly<{ logged: number; inferred: number; over: number; stated: number }>;

/** Whose limits are used. A certified package that prints limit blocks of its own has its own account. */
export type Account = Readonly<{
  /** The namespace of the package. `null` for the org, which is always the first account. */
  name: string | null;
  limits: PerMetric<Usage>;
  /** `[nanoseconds, total used]`, each time the total moves. */
  track: PerMetric<readonly (readonly [number, number])[]>;
  reconciliation: PerMetric<Reconciliation>;
}>;

export type MapNode = Readonly<{
  kind: NodeKind;
  /**
   * For `validation` and `workflow`, the object whose rules run. For `platform`, the code unit as the log writes it, such as
   * `DuplicateDetector`. `null` when the log does not name the component.
   */
  name: string | null;
  /** An integration procedure calls it. */
  remote: boolean;
}>;

/** What a span used of the limits of one account. */
export type Consumption = Readonly<{
  own: Amounts;
  /** The part of `own` that no line states. It comes from the jump between two limit counters. */
  inferred: Amounts;
  /** `own` plus every descendant. */
  total: Amounts;
}>;

/** Times are nanoseconds. A span comes after its parent, and the first span is the transaction. */
export type Span = Readonly<{
  parent: number | null;
  children: readonly number[];
  node: number;
  /** The method, the DML operation or the trigger event. `null` when the log does not say. */
  label: string | null;
  isConstructor: boolean;
  start: number;
  end: number;
  self: number;
  /** The part of `self` that a logged query, DML or callout took. */
  waiting: number;
  depth: number;
  /** The rows a DML writes. */
  rowsIn: number | null;
  /** By account. */
  consumption: readonly Consumption[];
}>;

export type DetailKind =
  | 'soql'
  | 'sosl'
  | 'dml'
  | 'received'
  | 'callout'
  | 'method'
  | 'triggerEvent'
  | 'flowElement'
  | 'subflow'
  | 'validationRule';

type DetailSum = Readonly<{
  count: number;
  rows: number;
  /** Nanoseconds. What runs inside another run of the same detail counts once. */
  time: number;
  /** How many of `count` are toward the limits of each account other than the org. */
  packaged: readonly Readonly<{ account: number; count: number }>[];
}>;

/** What a component did, one entry for each distinct text. */
export type Detail = DetailSum &
  Readonly<{
    kind: DetailKind;
    label: string | null;
    note: DetailNote | null;
    /** The same by visit, in the order they started. */
    uses: readonly DetailUse[];
  }>;

/** The part of a detail that one visit to its component did. */
export type DetailUse = DetailSum &
  Readonly<{
    span: number;
    /** The place in `uses` of the one that this one ran inside of. */
    within: number | null;
  }>;

/** The part of a detail of component `node` that the visits of one card did. */
export type CardDetail = Omit<Detail, 'uses'> & Readonly<{ node: number }>;

/**
 * `uncounted`: a query on custom metadata, which counts toward no limit. `countsOneRow`: a `SELECT COUNT()`, which uses one
 * row of the limit whatever number it gives. `text`: the log's own words.
 */
export type DetailNote = Readonly<{ kind: 'uncounted' } | { kind: 'countsOneRow' } | { kind: 'text'; text: string }>;

export type Failure = Readonly<{
  /** Nanoseconds. */
  at: number;
  /** When the log last repeats it, as it goes up the stack. */
  lastAt: number;
  /** The first line of what the log says. `null` for a validation rule that rejected the record with no message. */
  text: string | null;
  /** The validation rule that rejected the record. `null` for any other error, or when the log does not name it. */
  rule: string | null;
  span: number;
  fatal: boolean;
}>;

export type DispatchKind = 'queueable' | 'batch' | 'scheduled' | 'future' | 'event';

export type Dispatch = Readonly<{
  kind: DispatchKind;
  /** `null` when only a counter shows the launch, or when the job can be of more than one class. */
  name: string | null;
  account: number;
  span: number;
  /** Nanoseconds. */
  at: number;
  /**
   * A fatal error undid the work that the launch is part of, so the job never started. Never true of an event: it can be
   * published at once, whatever happens next, and the log does not say which way it was.
   */
  takenBack: boolean;
}>;

export type Transaction = Readonly<{
  /** `null` when no event names it. */
  title: string | null;
  entry: EntryKind;
  /**
   * The platform event that the trigger of this transaction can have received, without its suffix. The log often leaves the
   * suffix out, so it can also be an object. `null` when it can only be an object.
   */
  receivedEvent: string | null;
  events: number;
  /** Milliseconds since midnight, on the clock of `user`. */
  start: number;
  /** Milliseconds. */
  duration: number;
  /** The platform dropped part of the log, or the log stops before its end. */
  truncated: boolean;
  /** The debug level of each category, as the first line states it: `APEX_CODE` -> `FINE`. */
  levels: Readonly<Record<string, string>>;
  /** Who ran it. `null` when the log does not say. */
  userId: string | null;
  nodes: readonly MapNode[];
  spans: readonly Span[];
  /** By node. */
  details: readonly (readonly Detail[])[];
  errors: readonly Failure[];
  dispatches: readonly Dispatch[];
  /** The org first, then each package with limits of its own. */
  accounts: readonly [Account, ...Account[]];
}>;

/**
 * `entities`: one card per object (with its triggers, handlers, flows and rules), integration procedure, endpoint and
 * package. `classes`: Apex services and flows get their own card too.
 */
export type MapLevel = 'entities' | 'classes';

export type CardPart = Readonly<{ node: number; own: Amounts; inferred: Amounts; calls: number; errors: number }>;

/** One visit to a card, from the span that entered it. */
export type CardRun = Readonly<{ span: number; own: Amounts; inferred: Amounts }>;

/** A component has at most one card, so its node names the card. */
export type MapCard = Readonly<{
  node: number;
  own: Amounts;
  inferred: Amounts;
  rowsIn: number;
  /** How many times the object was written. 0 on the card of anything else. */
  writes: number;
  parts: readonly CardPart[];
  errors: readonly number[];
  runs: readonly CardRun[];
}>;

export type MapEdge = Readonly<{
  from: number;
  to: number;
  count: number;
  rows: number;
  /** The operations on an object, each once. */
  operations: readonly string[];
  /** What the calls used with everything below them. A call inside another one of the same edge counts once. */
  total: Amounts;
}>;

export type ExecutionMap = Readonly<{
  cards: readonly MapCard[];
  edges: readonly MapEdge[];
  /** The node of the card of each span. */
  cardOf: readonly number[];
}>;

/** One or more visits in a row to the same component from the same caller. Steps are in the order they ran. */
export type Step = Readonly<{
  /** Names the step: it is the same one when the lens or the account changes. */
  firstSpan: number;
  node: number;
  label: string | null;
  isConstructor: boolean;
  count: number;
  depth: number;
  own: number;
  inferred: number;
  total: number;
  /** What the steps before it used. */
  from: number;
  errors: readonly number[];
  children: number;
  /** Errors here and in every descendant. */
  deepErrors: number;
}>;

export type Severity = 'high' | 'mid' | 'info';

export type Finding = Readonly<
  { severity: Severity } & (
    | {
        kind: 'error';
        node: number;
        /** The visit that failed first. */
        span: number;
        text: string | null;
        rule: string | null;
        count: number;
        /**
         * What came after the last one. `continued`: more components ran. `stopped`: the error was fatal, and nothing ran.
         * `unknown`: the log proves neither.
         */
        aftermath: 'continued' | 'stopped' | 'unknown';
      }
    | {
        kind: 'repeatedQuery';
        node: number;
        /** The visit that ran it first. */
        span: number;
        query: string | null;
        count: number;
        /** The texts differ only in the values written in them. */
        valuesVary: boolean;
        /** By account, and out of how many queries of that account. */
        shares: readonly Readonly<{ account: number; count: number; used: number }>[];
        /** The account with the largest share. */
        account: number;
      }
    | { kind: 'repeatedProcedure'; node: number; runs: number; soql: number }
    | {
        kind: 'unloggedQueries';
        node: number;
        /** The account with most of them. */
        account: number;
        /** How many count toward `account`. */
        soql: number;
      }
    | { kind: 'silentProcedure'; node: number; milliseconds: number }
    | { kind: 'repeatedWrite'; node: number; writes: number }
    | { kind: 'limit'; account: number; metric: Metric; used: number; limit: number }
  )
>;

/** A transaction and the time it started on a clock that every transaction of the list shares. */
export type PlacedTransaction = Readonly<{ transaction: Transaction; startedAt: number }>;

/** Both places are in the list that `linkTransactions` was given. */
export type TransactionLink = Readonly<{
  transaction: number;
  /** What the launcher shows the entry to be, or the entry of the transaction when nothing launched it. */
  entry: EntryKind;
  launcher: Readonly<{
    transaction: number;
    dispatch: number;
    /** `time`: the launch has no name in the log, as of every `@future`, so only the order says which one it was. */
    matchedBy: 'name' | 'time';
    /**
     * Another transaction can be the real launcher: one launched a job like it at about that time, or this launch is so old
     * that the log of a later one is probably missing.
     */
    othersFit: boolean;
  }> | null;
}>;
