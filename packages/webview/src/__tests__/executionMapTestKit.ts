import { readTransaction, type Transaction } from '@alv/core/executionMap';

export type Lines = string | readonly Lines[];

const toLines = (lines: Lines): string[] => (typeof lines === 'string' ? lines.split('\n') : lines.flatMap(toLines));

export function logOf(lines: Lines, levels = 'APEX_CODE,FINE;SYSTEM,FINE'): string {
  let at = 0;
  const written = toLines(lines).map(line =>
    /^[A-Z]+(?:_[A-Z]+)+(?:$|\|)/.test(line) ? `16:00:00.1 (${++at}000000)|${line}` : line
  );
  return `${[`68.0 ${levels}`, ...written].join('\n')}\n`;
}

export const run = (name: string, ...inside: Lines[]): Lines => [
  'EXECUTION_STARTED',
  `CODE_UNIT_STARTED|[EXTERNAL]|01p1|${name}`,
  inside,
  `CODE_UNIT_FINISHED|${name}`,
  'EXECUTION_FINISHED'
];

export const futureRun = (name: string): Lines => [
  'EXECUTION_STARTED',
  'CODE_UNIT_STARTED|[EXTERNAL]|01p1|FutureHandler - state load',
  'CODE_UNIT_FINISHED|FutureHandler - state load',
  `CODE_UNIT_STARTED|[EXTERNAL]|01p1|${name}`,
  `CODE_UNIT_FINISHED|${name}`,
  'EXECUTION_FINISHED'
];

export const transactionOf = (...inside: Lines[]): Transaction => readTransaction(logOf(run('Caller.run()', inside)));

export const method = (name: string, ...inside: Lines[]): Lines => [
  `METHOD_ENTRY|[1]|01p2|${name}()`,
  inside,
  `METHOD_EXIT|[1]|01p2|${name}()`
];

export const query = (rows = 1, text = 'SELECT Id FROM Product2'): Lines => [
  `SOQL_EXECUTE_BEGIN|[2]|Aggregations:0|${text}`,
  `SOQL_EXECUTE_END|[2]|Rows:${rows}`
];

export const queries = (count: number, text?: string): Lines => Array.from({ length: count }, () => query(1, text));

export const write = (operation: string, object: string, rows = 1, ...inside: Lines[]): Lines => [
  `DML_BEGIN|[3]|Op:${operation}|Type:${object}|Rows:${rows}`,
  inside,
  'DML_END|[3]'
];

export const trigger = (object: string, event: string, ...inside: Lines[]): Lines => {
  const unit = `${object}Trigger on ${object} trigger event ${event}|__sfdc_trigger/${object}Trigger`;
  return [`CODE_UNIT_STARTED|[EXTERNAL]|01q1|${unit}`, inside, `CODE_UNIT_FINISHED|${unit}`];
};

export const enqueue = (job: string): Lines => [
  `CONSTRUCTOR_ENTRY|[4]|01p3|<init>()|${job}`,
  `CONSTRUCTOR_EXIT|[4]|01p3|<init>()|${job}`,
  'SYSTEM_METHOD_ENTRY|[4]|System.enqueueJob(Object)',
  'SYSTEM_METHOD_EXIT|[4]|System.enqueueJob(Object)'
];

export const startBatch: Lines = [
  'SYSTEM_METHOD_ENTRY|[4]|Database.executeBatch(Object)',
  'SYSTEM_METHOD_EXIT|[4]|Database.executeBatch(Object)'
];

export const failure = (text: string): Lines => `EXCEPTION_THROWN|[5]|${text}`;

const procedure = (name: string, ...inside: Lines[]): Lines => [
  `USER_DEBUG|[6]|INFO|IP_START ${name}`,
  method('omnistudio.IntegrationProcedureService.runIntegrationService', inside)
];

const LABELS = {
  soql: ['Number of SOQL queries', 100],
  dml: ['Number of DML statements', 150],
  dmlRows: ['Number of DML rows', 10_000],
  cpu: ['Maximum CPU time', 10_000],
  callouts: ['Number of callouts', 100],
  rows: ['Number of query rows', 50_000],
  future: ['Number of future calls', 50],
  queue: ['Number of queueable jobs added to the queue', 50]
} as const;

export const counters = (used: Partial<Record<keyof typeof LABELS, number>>, namespace = '(default)'): Lines =>
  [
    `LIMIT_USAGE_FOR_NS|${namespace}|`,
    ...Object.entries(LABELS).map(
      ([metric, [label, limit]]) => `  ${label}: ${used[metric as keyof typeof LABELS] ?? 0} out of ${limit}`
    ),
    ''
  ].join('\n');

export const MAX_SIZE_REACHED = '*********** MAXIMUM DEBUG LOG SIZE REACHED ***********';
export const TOO_MANY_QUERIES = 'System.LimitException: Too many SOQL queries: 101';

export const orderActivation = logOf([
  run(
    'OrderActivationRest.activate()',
    'SYSTEM_METHOD_ENTRY|[1]|RestRequest.getParams()',
    'SYSTEM_METHOD_EXIT|[1]|RestRequest.getParams()',
    query(7, 'SELECT Id FROM Order WHERE Id IN :ids'),
    method('PricingService.reprice', queries(27, 'SELECT Id, Rate__c FROM Discount__c WHERE Product__c = :productId')),
    write('Update', 'OrderItem', 21, trigger('OrderItem', 'AfterUpdate', method('OrderItemHandler.rollUp', query()))),
    write(
      'Update',
      'Order',
      7,
      trigger(
        'Order',
        'AfterUpdate',
        write('Insert', 'Asset', 14, write('Insert', 'Case', 7, trigger('Case', 'BeforeInsert', query(7)))),
        counters({ soql: 30, dml: 4, dmlRows: 49 }),
        procedure(
          'Order_Enrichment',
          queries(6),
          'CALLOUT_REQUEST|[7]|System.HttpRequest[Endpoint=https://pricing.example.com/quotes, Method=POST]',
          'CALLOUT_RESPONSE|[7]|System.HttpResponse[Status=OK, StatusCode=200]',
          counters({ soql: 72, dml: 4, dmlRows: 49, callouts: 1 }),
          write('Update', 'Account', 7, failure(TOO_MANY_QUERIES))
        )
      )
    ),
    write(
      'Insert',
      'Provisioning_Request__c',
      7,
      trigger('Provisioning_Request', 'AfterInsert', enqueue('ProvisioningJob'))
    ),
    write('Insert', 'Order_Activated__e', 7),
    write('Insert', 'Integration_Log__c'),
    counters({ soql: 72, rows: 54, dml: 8, dmlRows: 71, callouts: 1, cpu: 900, queue: 1, future: 1 }),
    'ENTERING_MANAGED_PKG|FSL',
    counters({ soql: 9 }, 'FSL')
  )
]);

export const provisioningJob = logOf(run('ProvisioningJob', counters({ dml: 120 })));
