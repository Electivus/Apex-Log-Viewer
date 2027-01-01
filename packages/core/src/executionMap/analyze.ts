import { Accounts, enteredPackage, ORG } from './accounts.js';
import type { EventName } from './catalog.js';
import { Components, useDetail, type DraftDetail, type SpanOptions } from './components.js';
import type { DetailKind, Dispatch, EntryKind, Failure } from './contracts.js';
import { Ledger, type AccountUse } from './ledger.js';
import { flowCounter, lineUsage, onlyCounts } from './limits.js';
import { field, fieldText, integer } from './line.js';
import type { Log, Reentry, Row } from './log.js';
import { DEFAULT } from './namespaces.js';
import {
  apexUnit,
  automationUnit,
  endpointIn,
  eventOf,
  hostOf,
  isHostWhole,
  jobOf,
  launchOf,
  procedureInAssignment,
  procedureInDebug,
  triggerUnit
} from './recognize.js';
import { afterPrefix, objectKey, withoutLastWord, withoutLayout } from './text.js';

export type Analysis = Readonly<{
  title: string | null;
  entry: EntryKind;
  receivedEvent: string | null;
  userId: string | null;
  components: Components;
  errors: readonly Failure[];
  dispatches: readonly Dispatch[];
  accounts: readonly AccountUse[];
  packages: readonly string[];
}>;

export function analyzeLog(log: Log): Analysis {
  return new Analyzer(log).run();
}

type Implied = Readonly<{ node: number; span: number }>;

type Made = { name: string; lineNumber: number; isOnlyOne: boolean; launched: boolean };

type Frame = {
  id: number;
  end: number;
  span: number;
  burnsCpu: boolean;
  owns: boolean;
  implied: Implied | null;
  lastPackage: number | null;
  made: Made | null;
};

type Visit = Readonly<{ span: number; owns: boolean; burnsCpu: boolean }>;

const ERROR_REPEATS_WITHIN_EVENTS = 30;
const PROCEDURE_NAMED_WITHIN_EVENTS = 60;

const RUNNING_CODE: ReadonlySet<EventName | undefined> = new Set<EventName>([
  'CODE_UNIT_STARTED',
  'CONSTRUCTOR_ENTRY',
  'METHOD_ENTRY',
  'SYSTEM_METHOD_ENTRY',
  'SOQL_EXECUTE_BEGIN',
  'DML_BEGIN',
  'CALLOUT_REQUEST',
  'FLOW_ELEMENT_BEGIN'
]);

class Analyzer {
  readonly #log: Log;
  readonly #accounts: Accounts;
  readonly #components = new Components();
  readonly #ledger: Ledger;
  readonly #errors: (Failure & { event: number })[] = [];
  readonly #stack: Frame[] = [];
  #clock: number;
  #title: string | null | undefined;
  /** The first unit that the engine does not know. It names the transaction when no other unit does. */
  #wrapper: string | null = null;
  readonly #undone: { from: number; to: number }[] = [];
  readonly #lastCode = new Map<number, number>();
  #entry: EntryKind = 'apex';
  #receivedEvent: string | null = null;
  #userId: string | null = null;
  #isPlatformUser = false;
  #sawRest = false;
  /** The validation rule that the log has not said the result of. */
  #rule: string | null = null;

  constructor(log: Log) {
    this.#log = log;
    this.#accounts = new Accounts(log);
    this.#ledger = new Ledger(log, this.#accounts, this.#components);
    const whole = log.row(0);
    this.#clock = whole.startNs;
    const span = this.#components.open(null, this.#components.node('entry', null), whole.startNs);
    this.#push(0, whole, { span, owns: false, burnsCpu: true });
  }

  run(): Analysis {
    const log = this.#log;
    let reentry = 0;
    for (let id = 1; id <= log.eventCount; id++) {
      for (; log.reentries[reentry]?.next === id; reentry++) {
        this.#reenter(log.reentries[reentry]!);
      }
      this.#event(id);
    }
    while (this.#stack.length > 1) {
      this.#closeTop(log.eventCount + 1);
    }
    return this.#finish();
  }

  get #top(): Frame {
    return this.#stack[this.#stack.length - 1]!;
  }

  #push(id: number, row: Row, visit: Visit): void {
    this.#stack.push({ id, end: row.endNs, ...visit, implied: null, lastPackage: null, made: null });
  }

  #event(id: number): void {
    const row = this.#log.row(id);
    while (this.#stack.length > 1 && this.#top.id !== row.parent) {
      this.#closeTop(id);
    }
    this.#spend(row.startNs);
    const visit = this.#visit(id, row);
    if (row.isFrame) {
      this.#push(id, row, visit);
    }
  }

  #spend(until: number): void {
    const time = until - this.#clock;
    if (time <= 0) {
      return;
    }
    const { span, burnsCpu } = this.#top;
    const spending = this.#components.spans[span]!;
    spending.self += time;
    if (burnsCpu) {
      this.#ledger.ran(span, time);
    } else {
      spending.waiting += time;
    }
    this.#clock = until;
  }

  #closeTop(id: number): void {
    this.#spend(this.#top.end);
    const { span, end, owns, implied } = this.#stack.pop()!;
    const { spans } = this.#components;
    if (owns) {
      spans[span]!.end = Math.max(spans[span]!.end, end);
      this.#ledger.opaque.end(span, id);
    }
    if (implied) {
      spans[implied.span]!.end = Math.max(spans[implied.span]!.end, this.#clock);
    }
  }

  #frameOf(id: number): Frame | undefined {
    let low = 0;
    let high = this.#stack.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#stack[middle]!.id < id) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return this.#stack[low]?.id === id ? this.#stack[low] : undefined;
  }

  #reenter(reentry: Reentry): void {
    const span = this.#frameOf(this.#log.row(reentry.package).parent)?.lastPackage ?? null;
    if (span !== null) {
      this.#ledger.opaque.end(span, reentry.next);
    }
  }

  #visit(id: number, row: Row): Visit {
    const log = this.#log;
    const at = row.startNs;
    const span = this.#top.span;
    const stay: Visit = { span, owns: false, burnsCpu: true };
    const wait: Visit = { span, owns: false, burnsCpu: false };
    if (log.saysNothing(id)) {
      return stay;
    }
    const name = log.name(id);
    switch (name) {
      case 'USER_INFO':
        this.#userInfo(log.line(id), row);
        return stay;
      case 'CODE_UNIT_STARTED':
        return this.#codeUnit(id, span, at);
      case 'METHOD_ENTRY':
      case 'CONSTRUCTOR_ENTRY':
        return this.#method(id, name, span, at);
      case 'SYSTEM_METHOD_ENTRY':
        this.#systemMethod(id, row, span);
        return stay;
      case 'ENTERING_MANAGED_PKG':
        return this.#managedPackage(id, span);
      case 'SOQL_EXECUTE_BEGIN':
        if (!row.cut) {
          this.#query(id, row, span);
        }
        return wait;
      case 'SOSL_EXECUTE_BEGIN':
        this.#detail(id, span, 'sosl', log.text(id));
        return wait;
      case 'DML_BEGIN':
        return this.#dml(id, row, span);
      case 'CALLOUT_REQUEST':
        return this.#callout(id, row, span);
      case 'FLOW_START_INTERVIEWS_BEGIN': {
        const flow = log.text(id) || null;
        this.#start(flow, 'flow');
        return this.#enterOpaque(span, this.#components.node('flow', flow), id, null);
      }
      case 'FLOW_BULK_ELEMENT_BEGIN': {
        const [type, element] = log.text(id).split(' - ', 2);
        const detail = this.#detail(id, span, 'flowElement', element ?? type!);
        detail.note = type ? { kind: 'text', text: type } : detail.note;
        return stay;
      }
      case 'FLOW_SUBFLOW_DETAIL':
        this.#detail(id, span, 'subflow', log.text(id), 0);
        return stay;
      case 'VALIDATION_RULE':
        this.#rule = log.text(id) || null;
        this.#detail(id, span, 'validationRule', log.text(id), 0);
        return stay;
      case 'VALIDATION_PASS':
        this.#rule = null;
        return stay;
      case 'VALIDATION_FAIL':
      case 'FLOW_ELEMENT_ERROR':
      case 'EXCEPTION_THROWN':
      case 'FATAL_ERROR':
        this.#failure(id, name, span, at);
        return stay;
      case 'LIMIT_USAGE_FOR_NS': {
        const block = this.#accounts.block(id);
        if (block) {
          for (const [metric, stated] of block.stated) {
            this.#ledger.checkpoint(block.account, metric, stated, id, span, this.#clock);
          }
        }
        return stay;
      }
      case 'FLOW_START_INTERVIEW_LIMIT_USAGE':
      case 'FLOW_INTERVIEW_FINISHED_LIMIT_USAGE':
      case 'FLOW_ELEMENT_LIMIT_USAGE':
      case 'FLOW_BULK_ELEMENT_LIMIT_USAGE': {
        const counter = flowCounter(log, id);
        if (counter) {
          this.#ledger.checkpoint(ORG, counter.metric, counter.stated, id, span, this.#clock);
        }
        return stay;
      }
      default:
        return stay;
    }
  }

  #detail(
    id: number,
    span: number,
    kind: DetailKind,
    label: string | null,
    time = this.#log.row(id).endNs - this.#log.row(id).startNs,
    rows = 0
  ): DraftDetail {
    const detail = this.#components.detail(span, kind, label);
    useDetail(detail, span, id, { time, rows }, event => this.#frameOf(event) !== undefined);
    return detail;
  }

  #enter(parent: number, node: number, at: number, options?: SpanOptions): Visit {
    return { span: this.#components.open(parent, node, at, options), owns: true, burnsCpu: true };
  }

  #enterOpaque(parent: number, node: number, id: number, account: number | null): Visit {
    const visit = this.#enter(parent, node, this.#log.row(id).startNs);
    const { depth } = this.#components.spans[visit.span]!;
    this.#ledger.opaque.start({ span: visit.span, depth, from: id, account });
    return visit;
  }

  #start(title: string | null, entry: EntryKind): void {
    if (this.#title === undefined) {
      this.#title = title;
      this.#entry = entry;
    }
  }

  #userInfo(line: string, row: Row): void {
    this.#isPlatformUser = line.includes('autoproc@');
    const isWhole = !row.cut || field(line, 4) !== undefined;
    this.#userId ??= (isWhole && field(line, 3)) || null;
  }

  #entity(name: string, at: number): number {
    const top = this.#top;
    const running = this.#components.spans[top.span]!.node;
    const node = this.#components.objectOfUnit(name, running);
    if (running === node) {
      return top.span;
    }
    if (top.implied?.node !== node) {
      top.implied = { node, span: this.#components.open(top.span, node, at) };
    }
    this.#components.spans[top.implied.span]!.end = at;
    return top.implied.span;
  }

  #codeUnit(id: number, span: number, at: number): Visit {
    const components = this.#components;
    const text = this.#log.text(id);
    const stay: Visit = { span, owns: false, burnsCpu: true };
    const codeOf = this.#accounts.ofFrame(id);

    const unit = triggerUnit(text);
    if (unit) {
      const parent = this.#entity(unit.object, at);
      const node = components.node('trigger', unit.trigger);
      const visit = this.#enter(parent, node, at, { label: unit.event, codeOf });
      this.#detail(id, visit.span, 'triggerEvent', unit.event);
      if (this.#title === undefined) {
        this.#receivedEvent = eventOf(unit);
      }
      this.#start(unit.trigger, this.#isPlatformUser && this.#receivedEvent !== null ? 'event' : 'trigger');
      return visit;
    }
    const automation = automationUnit(text);
    if (automation) {
      const parent = this.#entity(automation.object, at);
      return automation.kind === 'flow'
        ? { ...stay, span: parent }
        : this.#enter(parent, components.node(automation.kind, automation.object), at);
    }
    if (text === 'SLA' || text === 'DuplicateDetector') {
      return this.#enter(span, components.node('platform', text), at);
    }
    if (text === '' || text.endsWith('LimitTracker') || text.endsWith('state load')) {
      return stay; // internal wrappers of the OmniStudio and @future runtimes: no component of their own
    }

    const running = apexUnit(text);
    switch (running.kind) {
      case 'anonymous':
        this.#start(null, 'anonymous');
        return stay;
      case 'page':
        this.#start(running.name, 'page');
        return this.#enter(span, components.node('page', running.name), at, { codeOf });
      case 'other':
        this.#wrapper ??= text;
        return this.#enter(span, components.node('platform', text), at, { codeOf });
      case 'method':
      case 'job': {
        const { kind, className, method } = running;
        const node = components.node('apex', className);
        if (components.kindAt(span) === 'ip') {
          components.nodes[node]!.remote = true;
        }
        this.#start(method === null ? className : `${className}.${method}`, kind === 'job' ? 'job' : 'apex');
        return this.#enter(span, node, at, { label: method, codeOf });
      }
    }
  }

  #method(id: number, event: EventName, span: number, at: number): Visit {
    const log = this.#log;
    const components = this.#components;
    const stay: Visit = { span, owns: false, burnsCpu: true };
    const isConstructor = event === 'CONSTRUCTOR_ENTRY';
    const text = log.text(id);
    const name = this.#classOf(id, text);
    if (this.#entry === 'job' && log.name(log.row(id).parent) === 'CODE_UNIT_STARTED') {
      this.#entry = jobOf(text) ?? this.#entry;
    }
    if (isConstructor && name !== null) {
      this.#made(name, log.row(id).lineNumber);
    }
    if (
      text.includes('OmniDesignerConnect.integrationProcedureExecute') ||
      text.includes('IntegrationProcedureService.runIntegration')
    ) {
      return this.#enterOpaque(span, components.node('ip', this.#procedureName(id)), id, null);
    }
    if (text.includes('OmniDesignerConnect.executeDataMapper')) {
      return this.#enterOpaque(span, components.node('ip', 'Data Mapper'), id, null);
    }
    if (name === null) {
      return stay;
    }
    const parts = text.split('(', 1)[0]!.split('.');
    if (!isConstructor && parts.length === 2 && parts[0] === parts[1]) {
      return stay; // static initialiser
    }
    const label = isConstructor ? null : parts[parts.length - 1]!;
    const node = components.node('apex', name);
    const visit =
      components.spans[span]!.node === node
        ? stay
        : this.#enter(span, node, at, { label, isConstructor, codeOf: this.#accounts.ofFrame(id) });
    const lacksMethod = log.row(id).cut && text.endsWith('.') && !text.includes('(');
    if (!isConstructor && !lacksMethod) {
      this.#detail(id, visit.span, 'method', label);
    }
    return visit;
  }

  #classOf(id: number, text: string): string | null {
    if (!field(this.#log.line(id), 3)) {
      return null;
    }
    const [first, second] = text.split('(', 1)[0]!.split('.', 2);
    const { namespace, cut } = this.#log.row(id);
    const isInPackage = namespace !== DEFAULT && first === namespace && second !== undefined;
    const name = isInPackage ? `${namespace}.${second}` : first!;
    return cut && name.endsWith('.') ? null : name;
  }

  #made(name: string, lineNumber: number): void {
    const frame = this.#top;
    if (!frame.made || frame.made.launched) {
      frame.made = { name, lineNumber, isOnlyOne: true, launched: false };
    } else {
      const isOnlyOne = frame.made.isOnlyOne && frame.made.name === name;
      frame.made = { name, lineNumber, isOnlyOne, launched: false };
    }
  }

  #systemMethod(id: number, row: Row, span: number): void {
    const text = this.#log.text(id);
    this.#sawRest ||= text.startsWith('RestRequest.');
    const kind = launchOf(text);
    if (!kind) {
      return;
    }
    // The line does not say the class of the job. It is the object made in the line of this launch, or the only one that the
    // same method made since the launch before.
    const { made } = this.#top;
    const isKnown = made && (made.isOnlyOne || made.lineNumber === row.lineNumber);
    this.#ledger.dispatches.push({
      kind,
      name: isKnown ? made.name : null,
      account: this.#accounts.ofFrame(id),
      span,
      at: row.startNs,
      event: id
    });
    if (made) {
      made.launched = true;
    }
  }

  /** The key of the procedure that event `id` runs. The line has only the signature, so read it from the lines before. */
  #procedureName(id: number): string | null {
    const log = this.#log;
    for (let i = id - 1; i > 0 && i > id - PROCEDURE_NAMED_WITHIN_EVENTS; i--) {
      let name: string | null = null;
      if (log.name(i) === 'USER_DEBUG') {
        const text = log.text(i);
        name = procedureInDebug(log.endsCut(i) ? withoutLastWord(text) : text);
      } else if (log.name(i) === 'VARIABLE_ASSIGNMENT') {
        name = procedureInAssignment(log.line(i));
      }
      if (name) {
        return name;
      }
    }
    return null;
  }

  #managedPackage(id: number, span: number): Visit {
    const { spans } = this.#components;
    const name = enteredPackage(this.#log, id);
    const node = this.#components.node('package', name);
    if (spans[span]!.node === node) {
      return { span, owns: false, burnsCpu: true };
    }
    const last = this.#top.lastPackage;
    if (last !== null && spans[last]!.node === node) {
      return { span: last, owns: true, burnsCpu: true };
    }
    const visit = this.#enterOpaque(span, node, id, this.#accounts.ofNamespace(name));
    this.#top.lastPackage = visit.span;
    return visit;
  }

  #query(id: number, row: Row, span: number): void {
    const text = withoutLayout(this.#log.text(id));
    const usage = lineUsage(this.#log, id);
    const detail = this.#detail(id, span, 'soql', text, undefined, row.rows ?? 0);
    if (usage === null) {
      detail.note = { kind: 'uncounted' };
    } else if (onlyCounts(text)) {
      detail.note = { kind: 'countsOneRow' };
    }
    this.#ledger.consume(id, span, this.#clock, detail, usage);
    const aggregations = afterPrefix(fieldText(this.#log.line(id), 3), 'Aggregations:');
    if (integer(aggregations ?? '')) {
      this.#ledger.ranSubquery(id, span);
    }
  }

  #dml(id: number, row: Row, span: number): Visit {
    const line = this.#log.line(id);
    const rows = row.rows ?? 0;
    const usage = lineUsage(this.#log, id);
    const operation = afterPrefix(fieldText(line, 3), 'Op:') || null;
    // In a cut line, only the `|` after the object shows that its name is whole.
    const isWhole = !row.cut || field(line, 5) !== undefined;
    const object = (isWhole && afterPrefix(fieldText(line, 4), 'Type:')) || null;
    if (object === null) {
      if (!row.cut) {
        throw new Error(`A DML line does not say which object it writes: event ${id}`);
      }
      this.#ledger.consume(id, span, this.#clock, null, usage);
      return { span, owns: false, burnsCpu: false };
    }
    const label = operation === null ? object : `${operation} ${object}`;
    const detail = this.#detail(id, span, 'dml', label, undefined, rows);
    this.#ledger.consume(id, span, this.#clock, detail, usage);
    const visit = this.#enter(span, this.#components.object(object), row.startNs, { label: operation });
    this.#detail(id, visit.span, 'received', operation, undefined, rows);
    this.#components.spans[visit.span]!.rowsIn = row.rows;
    if (object.endsWith('__e')) {
      const account = this.#accounts.ofLine(id);
      this.#ledger.dispatches.push({
        kind: 'event',
        name: objectKey(object),
        account,
        span,
        at: row.startNs,
        event: id
      });
    }
    return { ...visit, burnsCpu: false };
  }

  #callout(id: number, row: Row, span: number): Visit {
    const line = this.#log.line(id);
    const usage = lineUsage(this.#log, id);
    const url = endpointIn(line);
    const isWhole = !row.cut || !line.endsWith(url);
    if (!isWhole && !isHostWhole(url)) {
      this.#ledger.consume(id, span, this.#clock, null, usage);
      return { span, owns: false, burnsCpu: false };
    }
    // The `?` after the path shows that it is whole.
    const detail = isWhole || url.includes('?') ? this.#detail(id, span, 'callout', url.split('?', 1)[0]!) : null;
    const visit = this.#enter(span, this.#components.node('callout', hostOf(url) || null), row.startNs);
    this.#ledger.consume(id, visit.span, this.#clock, detail, usage);
    return { ...visit, burnsCpu: false };
  }

  #failure(id: number, name: EventName, span: number, at: number): void {
    const fatal = name === 'FATAL_ERROR';
    if (fatal) {
      this.#undone.push(this.#undoneBy(id));
    }
    const text = this.#log.text(id).split('\n', 1)[0] || null;
    const isRule = name === 'VALIDATION_FAIL';
    const rule = isRule ? this.#rule : null;
    if (isRule) {
      this.#rule = null;
    }
    const previous = this.#errors[this.#errors.length - 1];
    if (!isRule && previous?.text === text && this.#goesOnUp(previous.event, id)) {
      this.#errors[this.#errors.length - 1] = { ...previous, lastAt: at, fatal: previous.fatal || fatal };
      return;
    }
    this.#errors.push({ event: id, at, lastAt: at, text, rule, span, fatal });
  }

  /**
   * Event `id` is exception `thrown` again, on its way up the stack or thrown by the code that caught it. That code was
   * already running, so a visit that started later failed on its own. Two errors of the same visit can be either, and then
   * count as one: the visit is marked anyway, and only the count can be low.
   */
  #goesOnUp(thrown: number, id: number): boolean {
    return id - thrown < ERROR_REPEATS_WITHIN_EVENTS && this.#log.row(id).parent < thrown;
  }

  /**
   * The events whose work fatal error `id` undoes. At the top, that is the whole execution. A unit inside another one, as a
   * trigger, can fail alone: its caller can catch the error and go on. Apex cannot catch the one of a limit, but the platform
   * can, as OmniStudio does, and then more code runs.
   */
  #undoneBy(id: number): { from: number; to: number } {
    const log = this.#log;
    const around = (at: number, event: EventName): number => {
      do {
        at = log.row(at).parent;
      } while (at !== 0 && log.name(at) !== event);
      return at;
    };
    const unit = around(id, 'CODE_UNIT_STARTED');
    const caller = unit && around(unit, 'CODE_UNIT_STARTED');
    const execution = around(id, 'EXECUTION_STARTED');
    const isLimit = log.text(id).startsWith('System.LimitException');
    if (caller === 0 || (isLimit && this.#lastCodeOf(execution) < id)) {
      return { from: execution, to: log.row(execution).subtreeEnd };
    }
    const write = around(unit, 'DML_BEGIN');
    return { from: write > caller ? write : unit, to: id };
  }

  /** The last event of an execution that only running code writes. */
  #lastCodeOf(execution: number): number {
    const known = this.#lastCode.get(execution);
    if (known !== undefined) {
      return known;
    }
    let id = this.#log.row(execution).subtreeEnd - 1;
    while (id > execution && !RUNNING_CODE.has(this.#log.name(id))) {
      id--;
    }
    this.#lastCode.set(execution, id);
    return id;
  }

  #finish(): Analysis {
    const { nodes, spans } = this.#components;
    spans[0]!.end = this.#log.row(0).endNs;
    const title = this.#title === undefined ? this.#wrapper : this.#title;
    nodes[0]!.name = title;
    if (this.#loadsAFuture()) {
      this.#entry = 'future';
    } else if (this.#entry === 'apex' && this.#sawRest) {
      this.#entry = 'rest';
    }
    return {
      title,
      entry: this.#entry,
      receivedEvent: this.#receivedEvent,
      userId: this.#userId,
      components: this.#components,
      errors: this.#errors.map(({ event: _event, ...error }) => error),
      dispatches: this.#ledger.dispatches.map(({ event, ...dispatch }) => ({
        ...dispatch,
        takenBack: dispatch.kind !== 'event' && this.#undone.some(({ from, to }) => from < event && event < to)
      })),
      accounts: this.#accounts.blockTotals().map((totals, account) => this.#ledger.close(account, totals)),
      packages: this.#accounts.packages
    };
  }

  /** One of the first units loads the state of a `@future` call. */
  #loadsAFuture(): boolean {
    const log = this.#log;
    let units = 0;
    for (let id = 1; id <= log.eventCount && units < 3; id++) {
      const parent = log.name(log.row(id).parent);
      if (log.name(id) === 'CODE_UNIT_STARTED' && (parent === undefined || parent === 'EXECUTION_STARTED')) {
        units++;
        if (log.text(id).includes('FutureHandler - state load')) {
          return true;
        }
      }
    }
    return false;
  }
}
