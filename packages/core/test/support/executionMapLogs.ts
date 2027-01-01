import {
  readTransaction,
  type Lens,
  type Metric,
  type NodeKind,
  type Reconciliation,
  type Transaction
} from '../../src/executionMap/index.ts';

export const LEVELS = '68.0 APEX_CODE,FINE;DB,INFO';
export const MAX_SIZE = '*********** MAXIMUM DEBUG LOG SIZE REACHED ***********';
export const SKIPPED = '*** Skipped 1,234 bytes of detailed log';

export const SELECT = ['SOQL_EXECUTE_BEGIN|[5]|Aggregations:0|SELECT Id FROM Account', 'SOQL_EXECUTE_END|[5]|Rows:3'];
export const INSERT = ['DML_BEGIN|[7]|Op:Insert|Type:Order|Rows:3', 'DML_END|[7]'];
export const CALLOUT = [
  'CALLOUT_REQUEST|[8]|System.HttpRequest[Endpoint=https://host/path, Method=GET]',
  'CALLOUT_RESPONSE|[8]|OK'
];
export const NEXT = 'METHOD_ENTRY|[2]|01p2|Next.run()';
export const NEXT_END = 'METHOD_EXIT|[2]|01p2|Next.run()';
export const CALLER = [
  'EXECUTION_STARTED',
  'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Caller.run()',
  'METHOD_ENTRY|[1]|01p1|Caller.run()'
];
export const CALLER_END = [
  'METHOD_EXIT|[1]|01p1|Caller.run()',
  'CODE_UNIT_FINISHED|Caller.run()',
  'EXECUTION_FINISHED'
];

export type Lines = string | readonly Lines[];

function toLines(steps: Lines): string[] {
  return typeof steps === 'string' ? steps.split('\n') : steps.flatMap(toLines);
}

export function logOf(steps: Lines, clock = '16:00:00.1'): string {
  let at = 0;
  const lines = toLines(steps).map(line =>
    /^[A-Z]+(?:_[A-Z]+)+(?:$|\|)/.test(line) ? `${clock} (${++at}000000)|${line}` : line
  );
  return `${[LEVELS, ...lines].join('\n')}\n`;
}

export function read(...steps: Lines[]): Transaction {
  return readTransaction(logOf(steps));
}

export function caller(...steps: Lines[]): Transaction {
  return read(CALLER, steps, CALLER_END);
}

export function endingIn(line: string): string {
  return logOf([CALLER, line]).slice(0, -1);
}

export function onWindows(log: string): string {
  return log.replaceAll('\n', '\r\n');
}

export function block(namespace: string, figures: Readonly<Record<string, number | string>>): string {
  const lines = Object.entries(figures).map(([label, used]) => `  ${label}: ${used} out of 50000`);
  return [`LIMIT_USAGE_FOR_NS|${namespace}|`, ...lines, ''].join('\n');
}

export const INFERRED = [
  ['soql', 'Number of SOQL queries'],
  ['rows', 'Number of query rows'],
  ['dml', 'Number of DML statements'],
  ['dmlRows', 'Number of DML rows'],
  ['callouts', 'Number of callouts']
] as const satisfies readonly (readonly [Lens & Metric, string])[];

export function total(label: string, used: number): string {
  return block('(default)', { [label]: used });
}

export function soqlTotal(used: number, namespace = '(default)'): string {
  return block(namespace, { 'Number of SOQL queries': used });
}

export function used(tx: Transaction, lens: Lens = 'soql', account = 0): [string | null, number, number][] {
  const found = new Map<string | null, [number, number]>();
  for (const { node, consumption } of tx.spans) {
    const { own, inferred } = consumption[account]!;
    const name = tx.nodes[node]!.name;
    const [logged, unlogged] = found.get(name) ?? [0, 0];
    found.set(name, [logged + own[lens] - inferred[lens], unlogged + inferred[lens]]);
  }
  return Array.from(found, ([name, [logged, unlogged]]): [string | null, number, number] => [
    name,
    logged,
    unlogged
  ]).filter(([, logged, unlogged]) => logged + unlogged > 0);
}

export function logged(tx: Transaction, account = 0): number[] {
  return INFERRED.map(([metric]) => tx.accounts[account]!.reconciliation[metric].logged);
}

export function sumsOf(tx: Transaction, metric: Metric, account = 0): [number, number, number] {
  const { logged: inLines, inferred, over }: Reconciliation = tx.accounts[account]!.reconciliation[metric];
  return [inLines, inferred, over];
}

export function names(tx: Transaction): (string | null)[] {
  return tx.nodes.map(node => node.name);
}

export function kinds(tx: Transaction, kind: NodeKind): (string | null)[] {
  return tx.nodes.filter(node => node.kind === kind).map(node => node.name);
}

export function labels(tx: Transaction): (string | null)[] {
  return tx.details.flat().map(detail => detail.label);
}

export const FSL = 1;

export function query(rows = 1, text = 'SELECT Id FROM Case', subqueries = 0): string[] {
  return [`SOQL_EXECUTE_BEGIN|[1]|Aggregations:${subqueries}|${text}`, `SOQL_EXECUTE_END|[1]|Rows:${rows}`];
}

export function save(object: string, ...inside: Lines[]): Lines[] {
  return [`DML_BEGIN|[2]|Op:Update|Type:${object}|Rows:1`, inside, 'DML_END|[2]'];
}

export function totals(org: [number, number], fsl: [number, number]): [string, string] {
  const of = (name: string, [soql, rows]: [number, number]) =>
    block(name, { 'Number of SOQL queries': soql, 'Number of query rows': rows });
  return [of('(default)', org), of('FSL', fsl)];
}

export const VISIT = logOf([
  'EXECUTION_STARTED',
  'CODE_UNIT_STARTED|[EXTERNAL]|01p1|Agenda.cancel()',
  'METHOD_ENTRY|[1]|01p1|Agenda.cancel()',
  query(1, 'SELECT Id FROM ServiceAppointment WHERE Id = :tmpVar1'),
  'METHOD_ENTRY|[2]|01p2|FSL.Engine.release(Id)',
  query(2, 'SELECT Id FROM ServiceResource WHERE Id = :tmpVar1'),
  'METHOD_EXIT|[2]|01p2|FSL.Engine.release(Id)',
  save(
    'ServiceAppointment',
    query(1, 'SELECT Id, (SELECT Id FROM ServiceResources) FROM ServiceAppointment WHERE Id IN :tmpVar1', 1),
    'DML_BEGIN|[4]|Op:Delete|Type:AssignedResource|Rows:1',
    query(1, 'SELECT Id FROM AssignedResource WHERE Id IN :tmpVar1'),
    'CODE_UNIT_STARTED|[EXTERNAL]|01q1|OnDelete on AssignedResource trigger event BeforeDelete|__sfdc_trigger/OnDelete',
    query(4, 'SELECT Id FROM Case WHERE Visit__c IN :tmpVar1'),
    'CODE_UNIT_FINISHED|OnDelete on AssignedResource trigger event BeforeDelete|__sfdc_trigger/OnDelete',
    'DML_END|[4]',
    visitTotals(2, 12),
    visitTotals(3, 0, 'FSL')
  ),
  'ENTERING_MANAGED_PKG|FSL',
  visitTotals(2, 20),
  visitTotals(65, 0, 'FSL'),
  CALLER_END
]).replaceAll('out of 50000', 'out of 100');

function visitTotals(soql: number, cpu: number, namespace = '(default)'): string {
  return block(namespace, {
    'Number of SOQL queries': soql,
    'Number of query rows': 5,
    'Number of DML statements': 1,
    'Number of DML rows': 1,
    'Maximum CPU time': cpu
  });
}
