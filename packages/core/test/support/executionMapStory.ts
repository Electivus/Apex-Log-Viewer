import type { Lens, Metric, Transaction } from '../../src/executionMap/index.ts';
import { INFERRED, LEVELS } from './executionMapLogs.ts';

/** The places of the accounts of a story: the org, and the package with limits of its own. */
const ORG = 0;
const FSL = 1;
const FSL_NAME = 'FSL';

/** How a total compares with the one before it and the lines between the two. */
type Move =
  /** Higher than the lines say. */
  | 'rise'
  /** What the lines say. */
  | 'exact'
  /** Lower than the lines say. */
  | 'short'
  /** Lower than the total before: the counter restarted, and then rose more than the lines say. */
  | 'restart'
  /** The counter restarted, and holds fewer lines than the log shows. */
  | 'shortRestart';

/** One thing that happens in a transaction, and the lines it logs. */
export type StoryStep =
  | { does: 'method' | 'constructor' | 'packageMethod' | 'packageTrigger' | 'flow' | 'procedure' | 'dml' | 'end' }
  /** A flow starts, and states its counter of queries before it runs anything. */
  | { does: 'countedFlow'; move: Move }
  /** The flow that started last ends an interview and starts the next, which states a higher counter of queries. */
  | { does: 'interview' }
  /** An exception ends what started last, which logs no end, and then what called it ends. */
  | { does: 'unwind' }
  /** The execution enters a managed package. The log does not say when it leaves. */
  | { does: 'enter'; package: string }
  /** A query and a callout. */
  | { does: 'query' }
  /** A query with a subquery, whose rows the log does not state. */
  | { does: 'subquery' }
  /** The limit block of an account states every total. */
  | { does: 'block'; account: number; move: Move }
  /** A counter of a flow states the total of queries alone. */
  | { does: 'counter'; move: Move };

/** The code of the org, and packages that share its limits. */
export const SHARED_LIMITS: readonly StoryStep[] = [
  { does: 'method' },
  { does: 'constructor' },
  { does: 'flow' },
  { does: 'countedFlow', move: 'rise' },
  { does: 'countedFlow', move: 'exact' },
  { does: 'interview' },
  { does: 'procedure' },
  { does: 'dml' },
  { does: 'end' },
  { does: 'unwind' },
  { does: 'enter', package: 'vlocity_cmt' },
  { does: 'enter', package: 'other' },
  { does: 'query' },
  { does: 'subquery' },
  { does: 'block', account: ORG, move: 'rise' },
  { does: 'block', account: ORG, move: 'exact' },
  { does: 'block', account: ORG, move: 'short' },
  { does: 'block', account: ORG, move: 'restart' },
  { does: 'block', account: ORG, move: 'shortRestart' },
  { does: 'counter', move: 'rise' },
  { does: 'counter', move: 'restart' }
];

/** The code of the org, a package that shares its limits, and FSL, which has its own. */
export const OWN_LIMITS: readonly StoryStep[] = [
  { does: 'method' },
  { does: 'packageMethod' },
  { does: 'packageTrigger' },
  { does: 'flow' },
  { does: 'countedFlow', move: 'rise' },
  { does: 'dml' },
  { does: 'end' },
  { does: 'unwind' },
  { does: 'enter', package: 'vlocity_cmt' },
  { does: 'enter', package: FSL_NAME },
  { does: 'query' },
  { does: 'subquery' },
  { does: 'block', account: ORG, move: 'rise' },
  { does: 'block', account: ORG, move: 'restart' },
  { does: 'block', account: FSL, move: 'rise' },
  { does: 'block', account: FSL, move: 'exact' },
  { does: 'block', account: FSL, move: 'short' },
  { does: 'block', account: FSL, move: 'restart' },
  { does: 'counter', move: 'rise' }
];

/**
 * More than the lines of a log ever add up to. What no line states comes in powers of 4 of it, a different one for each
 * total, so the sum that a component was charged says which totals it was charged for.
 */
const UNIT = 32;

type InferredMetric = Lens & Metric;
const METRICS: readonly InferredMetric[] = INFERRED.map(([metric]) => metric);

/** What a card of the map shows. A package has one for each component that calls it. */
type Component = Readonly<{ name: string; caller: number | null }>;

/** A stretch of the log, by event, in which something ran whose use has no lines. */
type Run = {
  readonly component: number;
  /** The one whose limits it uses. `null` for a flow or a procedure, which run code of any. */
  readonly account: number | null;
  readonly from: number;
  to: number;
  /** The runs it is inside of. */
  readonly inside: readonly Run[];
};

type Open = {
  readonly component: number;
  readonly exit: string;
  readonly isFlow: boolean;
  /** Whose code it is. `null` for what can use the limits of any: a flow, a procedure, an object. */
  readonly code: number | null;
  /** Whose limits a line here uses. `null` when the log leaves it in doubt, and then the story writes no line here. */
  account: number | null;
  run: Run | null;
};

/** What an account used of a metric since event `since`, which stated `total`. */
type Window = Readonly<{ total: number; since: number; lines: number }>;

/** Use that no line states, and the components that can have it. */
type Claim = Readonly<{ account: number; metric: InferredMetric; amount: number; at: number; payers: number[] }>;

type Line = Readonly<{ component: number; account: number; metric: InferredMetric; amount: number }>;

type Key = `${number} ${InferredMetric}`;
const key = (account: number, metric: InferredMetric): Key => `${account} ${metric}`;

/** A log, and what it says to whoever knows what happened. */
export class Story {
  #lines: string[] = [LEVELS];
  #events = 0;
  #components: Component[] = [{ name: 'Unit', caller: null }];
  #open: Open[] = [
    { component: 0, exit: 'CODE_UNIT_FINISHED|Unit.run()', isFlow: false, code: ORG, account: ORG, run: null }
  ];
  #runs: Run[] = [];
  #windows = new Map<Key, Window>();
  #subqueries: { at: number; account: number; component: number }[] = [];
  /** How many more totals the log can state. */
  #totalsLeft: number;
  #claims: Claim[] = [];
  #stated: Line[] = [];
  #over = new Map<Key, number>();
  #ownLimits: boolean;

  private constructor(ownLimits: boolean, length: number) {
    this.#ownLimits = ownLimits;
    this.#totalsLeft = length + 3;
    this.#event('EXECUTION_STARTED');
    this.#event('CODE_UNIT_STARTED|[EXTERNAL]|01p0|Unit.run()');
    this.#event('METHOD_ENTRY|[900]|01p0|Unit.run()');
    if (ownLimits) {
      this.#state(FSL, 'exact');
    }
  }

  /** The story of these steps, up to its end. `null` when a step cannot happen, or says the same as another one. */
  static of(steps: readonly StoryStep[], ownLimits: boolean): Story | null {
    const story = new Story(ownLimits, steps.length);
    if (!steps.every(step => story.#take(step))) {
      return null;
    }
    while (story.#open.length > 1) {
      story.#end();
    }
    story.#state(ORG, 'rise');
    if (ownLimits) {
      story.#state(FSL, 'rise');
    }
    story.#event('METHOD_EXIT|[900]|01p0|Unit.run()');
    story.#event('CODE_UNIT_FINISHED|Unit.run()');
    story.#event('EXECUTION_FINISHED');
    return story;
  }

  get log(): string {
    return `${this.#lines.join('\n')}\n`;
  }

  get #here(): Open {
    return this.#open.at(-1)!;
  }

  #window(account: number, metric: InferredMetric): Window {
    return this.#windows.get(key(account, metric)) ?? { total: 0, since: 0, lines: 0 };
  }

  #event(text: string): number {
    this.#events++;
    this.#lines.push(`16:00:00.1 (${this.#events}000000)|${text}`);
    return this.#events;
  }

  #component(name: string, caller: number | null): number {
    const known = this.#components.findIndex(component => component.name === name && component.caller === caller);
    return known >= 0 ? known : this.#components.push({ name, caller }) - 1;
  }

  #startRun(component: number, account: number | null, from: number, to: number): Run {
    const inside = this.#open.flatMap(({ run }) => run ?? []);
    const run = { component, account, from, to, inside };
    this.#runs.push(run);
    return run;
  }

  #take(step: StoryStep): boolean {
    const n = this.#events + 1; // names what starts here
    const { account, component } = this.#here;
    switch (step.does) {
      case 'method':
        this.#startCall(`K${n}`, 'METHOD', `[${n}]|01p${n}|K${n}.run()`, ORG);
        return true;
      case 'constructor':
        this.#startCall(`K${n}`, 'CONSTRUCTOR', `[${n}]|01p${n}|<init>()|K${n}`, ORG);
        return true;
      case 'packageMethod':
        this.#startCall(`${FSL_NAME}.K${n}`, 'METHOD', `[${n}]|01p${n}|${FSL_NAME}.K${n}.run()`, FSL);
        return true;
      case 'packageTrigger': {
        if (!this.#here.exit.startsWith('DML_END')) {
          return false;
        }
        const object = this.#components[component]!.name;
        const unit = `T${n} on ${object} trigger event BeforeInsert|__sfdc_trigger/${FSL_NAME}/T${n}`;
        const begin = `CODE_UNIT_STARTED|[EXTERNAL]|01q${n}|${unit}`;
        this.#start(`T${n}`, [begin], `CODE_UNIT_FINISHED|${unit}`, FSL, null);
        return true;
      }
      case 'flow':
      case 'countedFlow': {
        const begin = ['FLOW_START_INTERVIEWS_BEGIN|1', `FLOW_START_INTERVIEW_BEGIN|id|F${n}`];
        this.#start(`F${n}`, begin, 'FLOW_START_INTERVIEW_END|id\nFLOW_START_INTERVIEWS_END|1', null, account);
        if (step.does === 'countedFlow') {
          this.#countStart(step.move);
        }
        this.#logsNothing(); // the counter at its start is of what ran before it
        return true;
      }
      case 'interview': {
        const { isFlow, run } = this.#here;
        if (!isFlow || !run) {
          return false;
        }
        // Another interview ran before this one, so what this one reveals was used after the flow started.
        const window = this.#window(ORG, 'soql');
        this.#windows.set(key(ORG, 'soql'), { ...window, since: Math.max(window.since, run.from) });
        this.#event('FLOW_START_INTERVIEW_END|id');
        this.#event(`FLOW_START_INTERVIEW_BEGIN|id|${this.#components[component]!.name}`);
        this.#countStart('rise');
        return true;
      }
      case 'procedure': {
        const method = `[${n}]|01p${n}|ConnectApi.OmniDesignerConnect.integrationProcedureExecute(String)`;
        const begin = [`USER_DEBUG|[1]|DEBUG|IP_START P${n}`, `METHOD_ENTRY|${method}`];
        this.#start(`P${n}`, begin, `METHOD_EXIT|${method}`, null, ORG);
        this.#logsNothing();
        return true;
      }
      case 'dml': {
        if (account === null) {
          return false;
        }
        this.#line(component, account, 'dml', 1);
        this.#line(component, account, 'dmlRows', 2);
        // Next to a package with limits of its own, the first DML writes an object that only has its name.
        const isNamesake = this.#ownLimits && !this.#components.some(c => c.name === FSL_NAME && c.caller === null);
        const object = isNamesake ? FSL_NAME : `O${n}`;
        const begin = `DML_BEGIN|[${n}]|Op:Insert|Type:${object}|Rows:2`;
        // At this level, the log does not say whose the code inside a DML is.
        this.#start(object, [begin], `DML_END|[${n}]`, null, this.#ownLimits ? null : ORG);
        return true;
      }
      case 'end':
        if (this.#open.length === 1) {
          return false;
        }
        this.#end();
        return true;
      case 'unwind': {
        const [caller, thrower] = this.#open.slice(-2);
        // The end of a flow does not say which one it is, so here it would be the end of the one inside.
        if (this.#open.length < 3 || (caller!.isFlow && thrower!.isFlow)) {
          return false;
        }
        this.#event('EXCEPTION_THROWN|[1]|System.NullPointerException: x');
        this.#open.pop();
        this.#end();
        this.#stop(thrower!);
        return true;
      }
      case 'enter': {
        const own = step.package === FSL_NAME ? FSL : ORG;
        const entered = this.#component(step.package, component);
        const from = this.#event(`ENTERING_MANAGED_PKG|${step.package}`);
        this.#startRun(entered, own, from, from + 1);
        this.#here.account = account === own ? account : null;
        return true;
      }
      case 'query':
      case 'subquery': {
        if (account === null) {
          return false;
        }
        const subqueries = step.does === 'subquery' ? 1 : 0;
        const at = this.#event(`SOQL_EXECUTE_BEGIN|[${n}]|Aggregations:${subqueries}|SELECT Id FROM Account`);
        this.#event(`SOQL_EXECUTE_END|[${n}]|Rows:3`);
        this.#line(component, account, 'soql', 1);
        this.#line(component, account, 'rows', 3);
        if (step.does === 'subquery') {
          this.#subqueries.push({ at, account, component });
          return true;
        }
        this.#event(`CALLOUT_REQUEST|[${n}]|System.HttpRequest[Endpoint=https://h${n}/x, Method=GET]`);
        this.#event(`CALLOUT_RESPONSE|[${n}]|OK`);
        this.#line(this.#component(`h${n}`, null), account, 'callouts', 1);
        return true;
      }
      case 'block': {
        const windows = METRICS.map(metric => this.#window(step.account, metric));
        const saysTheSame =
          (step.move === 'short' && windows.every(({ lines }) => lines === 0)) ||
          ((step.move === 'restart' || step.move === 'shortRestart') && windows.every(({ total }) => total === 0));
        if (!saysTheSame) {
          this.#state(step.account, step.move);
        }
        return !saysTheSame;
      }
      case 'counter': {
        const { total } = this.#window(ORG, 'soql');
        if (step.move === 'restart' && total === 0) {
          return false;
        }
        this.#count(step.move, (used, isFlow) =>
          isFlow
            ? `FLOW_ELEMENT_LIMIT_USAGE|${Math.max(0, used - total)} SOQL queries, total ${used} out of 100`
            : `FLOW_INTERVIEW_FINISHED_LIMIT_USAGE|SOQL queries: ${used} out of 100`
        );
        return true;
      }
    }
  }

  #startCall(name: string, event: 'METHOD' | 'CONSTRUCTOR', text: string, account: number): void {
    this.#start(name, [`${event}_ENTRY|${text}`], `${event}_EXIT|${text}`, account, account);
  }

  #start(name: string, begin: string[], exit: string, code: number | null, account: number | null): void {
    begin.forEach(line => this.#event(line));
    const component = this.#component(name, null);
    this.#open.push({ component, exit, isFlow: exit.startsWith('FLOW'), code, account, run: null });
  }

  /** What started last logs no line for what it uses, from here on. */
  #logsNothing(): void {
    this.#here.run = this.#startRun(this.#here.component, null, this.#events, Infinity);
  }

  #end(): void {
    const open = this.#open.pop()!;
    open.exit.split('\n').forEach(line => this.#event(line));
    this.#stop(open);
  }

  #stop({ run }: Open): void {
    if (run) {
      run.to = this.#events;
    }
  }

  #line(component: number, account: number, metric: InferredMetric, amount: number): void {
    this.#stated.push({ component, account, metric, amount });
    const window = this.#window(account, metric);
    this.#windows.set(key(account, metric), { ...window, lines: window.lines + amount });
  }

  /** The limit block of the account. */
  #state(account: number, move: Move): void {
    const at = this.#events + 1;
    const figures = INFERRED.map(
      ([metric, label]) => `  ${label}: ${this.#total(account, metric, move, at)} out of 100`
    );
    this.#totalsLeft--;
    this.#event(`LIMIT_USAGE_FOR_NS|${account === ORG ? '(default)' : FSL_NAME}|`);
    this.#lines.push(...figures, '');
  }

  /** The counter that an interview states before it runs anything. */
  #countStart(move: Move): void {
    this.#count(move, used => `FLOW_START_INTERVIEW_LIMIT_USAGE|SOQL queries: ${used} out of 100`);
  }

  /** A counter of a flow. `line` writes it from the total and whether a flow is what started last. */
  #count(move: Move, line: (used: number, isFlow: boolean) => string): void {
    const used = this.#total(ORG, 'soql', move, this.#events + 1);
    this.#totalsLeft--;
    this.#event(line(used, this.#here.isFlow));
  }

  /** The total that event `at` states. It notes who has the part of it that no line states. */
  #total(account: number, metric: InferredMetric, move: Move, at: number): number {
    const { total, since, lines } = this.#window(account, metric);
    const unstated = UNIT * 4 ** this.#totalsLeft;
    const withoutOne = Math.max(0, lines - 1);
    const used =
      move === 'short'
        ? total + withoutOne
        : move === 'restart' && unstated + lines < total
          ? unstated + lines
          : move === 'shortRestart' && withoutOne < total
            ? withoutOne
            : move === 'exact' || move === 'shortRestart'
              ? total + lines
              : total + lines + unstated;
    const amount = Math.max(0, used - (used < total ? 0 : total) - lines);
    if (amount > 0) {
      this.#claims.push({ account, metric, amount, at, payers: this.#payers(account, metric, since, at) });
    } else if (used >= total) {
      const of = key(account, metric);
      this.#over.set(of, (this.#over.get(of) ?? 0) + total + lines - used);
    }
    this.#windows.set(key(account, metric), { total: used, since: at, lines: 0 });
    return used;
  }

  /**
   * The components that ran between two totals and can have used what no line states. When there are none, the one that pays
   * for it: a caller of the flow, or where the counter is.
   */
  #payers(account: number, metric: InferredMetric, since: number, at: number): number[] {
    const asked = this.#subqueries.filter(query => query.at > since && query.account === account);
    if (metric === 'rows' && asked.length > 0) {
      return asked.map(({ component }) => component);
    }
    let runs = this.#runs.filter(
      run => run.from < at && run.to > since && (run.account === null || run.account === account)
    );
    if (account !== ORG && runs.some(run => run.account === account)) {
      runs = runs.filter(run => run.account === account); // a flow can have run nothing of the package
    }
    // Whoever called another one that ran gives way to it.
    const innermost = runs.filter(run => !runs.some(other => other.inside.includes(run)));
    if (innermost.length > 0) {
      return innermost.map(({ component }) => component);
    }
    const { isFlow, run, component } = this.#here;
    if (!isFlow || run) {
      return [component];
    }
    const caller = this.#open
      .slice(0, -1)
      .reverse()
      .find(({ code }) => code === null || code === account);
    return [caller?.component ?? component];
  }

  #name(component: number): string {
    const { name, caller } = this.#components[component]!;
    return caller === null ? name : `${name} called by ${this.#components[caller]!.name}`;
  }

  #names(components: readonly number[]): string {
    return components.map(component => this.#name(component)).join(' or ') || 'nobody';
  }

  /** Which component of the story a span is a visit to. */
  #componentOf({ nodes, spans }: Transaction, span: number): number {
    const { node, parent } = spans[span]!;
    const caller = nodes[node]!.kind === 'package' && parent !== null ? nodes[spans[parent]!.node]!.name : null;
    return this.#components.findIndex(
      component =>
        component.name === nodes[node]!.name &&
        (component.caller === null ? null : this.#components[component.caller]!.name) === caller
    );
  }

  /** What `tx`, which was read from the log, says against what happened. */
  faults(tx: Transaction): string[] {
    const accounts = this.#ownLimits ? 2 : 1;
    if (tx.accounts.length !== accounts) {
      return [`${tx.accounts.length} accounts, and the log has ${accounts}`];
    }
    const faults: string[] = [];
    const components = tx.spans.map((_, span) => this.#componentOf(tx, span));
    for (let account = 0; account < accounts; account++) {
      for (const metric of METRICS) {
        const isOfThis = (of: Line | Claim) => of.account === account && of.metric === metric;
        const lines = this.#stated.filter(isOfThis);
        const claims = this.#claims.filter(isOfThis);
        const own = this.#components.map(() => 0);
        const charged = this.#components.map(() => 0);
        tx.spans.forEach(({ consumption, node }, span) => {
          const { own: all, inferred } = consumption[account]!;
          if (all[metric] === 0 && inferred[metric] === 0) {
            return;
          }
          const component = components[span]!;
          if (component < 0) {
            faults.push(`${metric}: ${tx.nodes[node]!.name} is no component of this log`);
            return;
          }
          own[component]! += all[metric] - inferred[metric];
          charged[component]! += inferred[metric];
        });

        const sum = (of: readonly { amount: number }[]) => of.reduce((total, { amount }) => total + amount, 0);
        const { total, lines: sinceTotal } = this.#window(account, metric);
        const { logged, inferred, over, stated } = tx.accounts[account]!.reconciliation[metric];
        for (const [what, found, expected] of [
          ['in lines', logged, sum(lines)],
          ['in no line', inferred, sum(claims)],
          ['in lines that no total holds', over, this.#over.get(key(account, metric)) ?? 0],
          ['in all', stated, total + sinceTotal]
        ] as const) {
          if (found !== expected) {
            faults.push(`${metric}: ${found} ${what}, and the log says ${expected}`);
          }
        }
        own.forEach((found, component) => {
          const expected = sum(lines.filter(line => line.component === component));
          if (found !== expected) {
            faults.push(`${metric}: the lines of ${this.#name(component)} add up to ${expected}, and it has ${found}`);
          }
        });
        for (const { amount, at, payers } of claims) {
          // The digit of the claim, in base 4, in what each component was charged.
          const parts = charged.map(all => Math.floor(all / amount) % 4);
          const paid = parts.flatMap((part, component) => (part === 0 ? [] : [component]));
          if (paid.length !== 1 || parts[paid[0]!] !== 1 || !payers.includes(paid[0]!)) {
            const should = `charged to ${this.#names(paid)}, should be ${this.#names(payers)}`;
            faults.push(`${metric}: event ${at} states ${amount} that no line explains, ${should}`);
          }
        }
      }
    }
    return faults;
  }
}
