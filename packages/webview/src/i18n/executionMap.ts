import type { DetailKind, DispatchKind, EntryKind, Lens, MapLevel, Metric, NodeKind } from '@alv/core/executionMap';

export type Plural = Readonly<{ one: string; other: string }>;
/** `short` fits in the line that a small panel has for all of them. */
export type Notice = Readonly<{ short: string; text: string }>;

export type ExecutionMapMessages = {
  title: string;
  loading: string;
  retry: string;
  loadFailed: string;
  unreadable: string;
  unreadableHint: string;
  openLog: string;
  views: { label: string; map: string; cascade: string; lanes: string };
  level: { label: string } & Record<MapLevel, string>;
  search: { label: string; clear: string; matches: Plural; contains: string };
  gauges: {
    label: string;
    whose: string;
    org: string;
    package: string;
    used: string;
    of: string;
    shareOfLimit: string;
    duration: string;
    noLimit: string;
  };
  metrics: Record<Metric | 'time', string>;
  longMetrics: Record<Metric, string>;
  metricOfPackage: string;
  kinds: Record<NodeKind | 'platformEvent', string>;
  shortKinds: Record<NodeKind | 'platformEvent', string>;
  entries: Record<EntryKind, string>;
  dispatches: Record<DispatchKind, string>;
  platformUnits: Record<'DuplicateDetector' | 'SLA', string>;
  /** What a DML line names when the list it writes does not say the object. */
  untypedObjects: Record<'Id' | 'SObject', string>;
  unnamed: string;
  rulesOf: string;
  workflowOf: string;
  constructorStep: string;
  errors: Plural;
  legend: { logged: string; inferred: string; edge: string };
  map: {
    label: Plural;
    help: string;
    zoomIn: string;
    zoomOut: string;
    fit: string;
    fitTitle: string;
    shareOfUse: string;
    inferred: string;
    moreParts: Plural;
    single: string;
    edge: string;
    launches: string;
    published: Plural;
    written: Plural;
    runs: Plural;
    calls: Plural;
    openTransaction: string;
    notLoaded: string;
    notLinked: string;
    notLinkedTitle: string;
    takenBack: string;
    takenBackTitle: string;
    unnamedJob: string;
    unnamedFuture: string;
  };
  parts: Record<'trigger' | 'flow' | 'validation' | 'workflow' | 'apex', Plural>;
  cascade: {
    label: string;
    step: string;
    own: string;
    inferred: string;
    total: string;
    scale: string;
    limit: string;
    onlySpending: string;
    via: string;
    hidden: Plural;
    noMatch: string;
    empty: string;
    expand: string;
    collapse: string;
  };
  lanes: {
    label: string;
    accumulated: string;
    accumulatedTime: string;
    used: string;
    noLimitForTime: string;
    limit: string;
    run: string;
  };
  cycle: {
    label: string;
    start: string;
    of: string;
    noLimits: string;
    byTime: string;
    byTimeTitle: string;
    searching: string;
    reading: string;
    failed: Plural;
    omitted: Plural;
    opened: string;
    othersFit: string;
    toggle: string;
    missingShort: string;
    missing: Plural;
    download: string;
    downloading: string;
    close: string;
  };
  findings: {
    title: string;
    toggle: Plural;
    none: string;
    severity: { high: string; mid: string; info: string };
    thrownIn: string;
    thrownMany: string;
    continued: string;
    stopped: string;
    ruleRejected: string;
    namedRuleRejected: string;
    repeatedQuery: string;
    repeatedQueryBody: string;
    and: string;
    shareOfTransaction: string;
    shareOfOrg: string;
    shareOfPackage: string;
    valuesVary: string;
    repeatedProcedure: string;
    repeatedProcedureBody: string;
    unloggedQueries: Plural;
    unloggedQueriesBody: string;
    silentProcedure: string;
    silentProcedureBody: string;
    repeatedWrite: string;
    repeatedWriteBody: string;
    repeatedPublish: string;
    repeatedPublishBody: string;
    limit: string;
    limitOfPackage: string;
    limitBody: string;
  };
  inspector: {
    label: string;
    close: string;
    back: string;
    ownUse: string;
    ownUseOrg: string;
    ownUsePackage: string;
    nothingUsed: string;
    estimated: string;
    inferred: string;
    inside: string;
    callers: string;
    callees: string;
    details: Record<DetailKind, string>;
    rows: Plural;
    uncounted: string;
    countsOneRow: string;
    countsTo: string;
    someCountTo: Plural;
    noText: string;
    file: string;
    events: Plural;
  };
  notices: {
    label: string;
    truncated: Notice;
    noMethods: Notice;
    noEnqueue: Notice;
    noLimits: Notice;
  };
};

export const executionMapEn: ExecutionMapMessages = {
  title: 'Execution Map',
  loading: 'Reading the log…',
  retry: 'Try again',
  loadFailed: 'Could not load the log: {error}',
  unreadable: 'This file does not look like an Apex log.',
  unreadableHint: 'The map needs the text of a debug log as Salesforce writes it.',
  openLog: 'Open log',
  views: { label: 'View', map: 'Map', cascade: 'Cascade', lanes: 'Lanes' },
  level: { label: 'Detail', entities: 'Entities', classes: 'Classes' },
  search: {
    label: 'Search class, object, flow…',
    clear: 'Clear search',
    matches: { one: '{count} match', other: '{count} matches' },
    contains: 'has {name}'
  },
  gauges: {
    label: 'Limits of the transaction',
    whose: 'Limits of',
    org: 'Org code',
    package: 'Package {name}',
    used: 'used',
    of: 'of {limit}',
    shareOfLimit: '{percent} of the limit',
    duration: 'total duration',
    noLimit: 'limit not in the log'
  },
  metrics: {
    soql: 'SOQL',
    rows: 'Rows read',
    dml: 'DML',
    dmlRows: 'Rows written',
    cpu: 'CPU',
    callouts: 'Callouts',
    future: '@future',
    queue: 'Queued jobs',
    time: 'Time'
  },
  longMetrics: {
    soql: 'SOQL queries',
    rows: 'Query rows',
    dml: 'DML statements',
    dmlRows: 'DML rows',
    cpu: 'CPU time (ms)',
    callouts: 'Callouts',
    future: '@future calls',
    queue: 'Queued jobs'
  },
  metricOfPackage: '{metric} of {name}',
  kinds: {
    entry: 'Entry',
    object: 'Object',
    ip: 'Integration Procedure',
    callout: 'Callout',
    package: 'Package',
    apex: 'Apex',
    flow: 'Flow',
    trigger: 'Trigger',
    validation: 'Validation',
    workflow: 'Workflow',
    platform: 'Platform',
    page: 'Visualforce page',
    platformEvent: 'Platform Event'
  },
  shortKinds: {
    entry: 'Entry',
    object: 'Object',
    ip: 'IP',
    callout: 'Callout',
    package: 'Package',
    apex: 'Apex',
    flow: 'Flow',
    trigger: 'Trigger',
    validation: 'Rule',
    workflow: 'Workflow',
    platform: 'Platform',
    page: 'Page',
    platformEvent: 'Event'
  },
  entries: {
    apex: 'Apex',
    rest: 'REST',
    future: 'Future',
    job: 'Async job',
    queueable: 'Queueable',
    batch: 'Batch',
    scheduled: 'Scheduled',
    event: 'Platform Event',
    trigger: 'Trigger',
    anonymous: 'Anonymous',
    flow: 'Flow',
    page: 'Visualforce page'
  },
  dispatches: {
    queueable: 'Queueable',
    batch: 'Batch',
    scheduled: 'Scheduled',
    future: 'Future',
    event: 'Platform Event'
  },
  platformUnits: { DuplicateDetector: 'Duplicate rules', SLA: 'Entitlement process (SLA)' },
  untypedObjects: { Id: 'Object given by Id', SObject: 'Object given as SObject' },
  unnamed: '{kind} not named in the log',
  rulesOf: 'Rules of {name}',
  workflowOf: 'Workflow of {name}',
  constructorStep: 'constructor',
  errors: { one: '{count} error', other: '{count} errors' },
  legend: {
    logged: 'in the log',
    inferred: 'inferred from the limit counters',
    edge: 'on each arrow: calls and the {lens} they use from there on'
  },
  map: {
    label: { one: 'Map with {count} component', other: 'Map with {count} components' },
    help: 'Arrow keys move between components, or pan when the map itself has the focus. Plus and minus zoom, 0 fits the map.',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit',
    fitTitle: 'Fit the map to the view',
    shareOfUse: '{percent} of the use',
    inferred: '{value} inferred',
    moreParts: { one: '+{count} more', other: '+{count} more' },
    single: 'This log has a single component. Nothing else was called.',
    edge: '{from} → {to}: {calls}, {value} of {lens} from there on',
    launches: 'Launches another transaction',
    published: { one: '{count} published', other: '{count} published' },
    written: { one: 'written once', other: 'written {count}×' },
    runs: { one: '{count} run', other: '{count} runs' },
    calls: { one: '{count} call', other: '{count} calls' },
    openTransaction: 'go to transaction',
    notLoaded: 'no log linked',
    notLinked: 'logs not linked',
    notLinkedTitle: 'the map does not link batch and scheduled jobs to their logs',
    takenBack: 'did not start',
    takenBackTitle: 'the fatal error undid this launch, so the job did not start',
    unnamedJob: 'Job not named in the log',
    unnamedFuture: 'Method not named in the log'
  },
  parts: {
    trigger: { one: 'trigger', other: '{count} triggers' },
    flow: { one: 'flow', other: '{count} flows' },
    validation: { one: 'rules', other: 'rules' },
    workflow: { one: 'workflow', other: '{count} workflows' },
    apex: { one: '{count} class', other: '{count} classes' }
  },
  cascade: {
    label: 'Steps in the order they ran',
    step: 'Step, in the order it ran',
    own: 'Own',
    inferred: 'Inferred',
    total: 'Total',
    scale: 'Where it was used',
    limit: '{value}, limit {limit}',
    onlySpending: 'Only steps that use {lens}',
    via: 'via {names}',
    hidden: {
      one: '{count} branch that uses no {lens} is left out. Classes that only pass the call along show as “via”.',
      other: '{count} branches that use no {lens} are left out. Classes that only pass the call along show as “via”.'
    },
    noMatch: 'No step has that name.',
    empty: 'No step uses {lens}.',
    expand: 'Expand {name}',
    collapse: 'Collapse {name}'
  },
  lanes: {
    label: 'Components over time',
    accumulated: '{lens} over time',
    accumulatedTime: 'Where the time went',
    used: '{used} of {limit}',
    noLimitForTime: 'time has no limit',
    limit: 'limit {limit}',
    run: '{name}: {value} in {time}'
  },
  cycle: {
    label: 'Execution cycle',
    start: 'start',
    of: '{metric} {used} of {limit}',
    noLimits: 'no limits in the log',
    byTime: 'matched by time only',
    byTimeTitle: 'The launch has no name in the log, so only the order of the transactions links them.',
    searching: 'Looking for nearby logs…',
    reading: 'Reading nearby logs: {done} of {total}',
    failed: { one: '{count} nearby log could not be read.', other: '{count} nearby logs could not be read.' },
    omitted: {
      one: '{count} nearby log was left out.',
      other: '{count} nearby logs were left out.'
    },
    opened: 'opened log',
    othersFit: 'Another transaction could have launched it too.',
    toggle: 'Cycle: {count}',
    missingShort: '{count} with no log linked',
    missing: {
      one: 'No log here could be linked to {count} launched transaction.',
      other: 'No log here could be linked to {count} launched transactions.'
    },
    download: 'Get nearby logs from the org',
    downloading: 'Getting nearby logs…',
    close: 'Close the cycle'
  },
  findings: {
    title: 'What to look at first',
    toggle: { one: '{count} finding', other: '{count} findings' },
    none: 'Nothing stood out in this transaction.',
    severity: { high: 'High', mid: 'Medium', info: 'Info' },
    thrownIn: 'Thrown in {name}.',
    thrownMany: '{count} times, first in {name}.',
    continued: 'The execution went on after the error.',
    stopped: 'The transaction stopped here.',
    ruleRejected: 'A validation rule rejected the record',
    namedRuleRejected: 'Validation rule {rule} rejected the record',
    repeatedQuery: '{name} repeats the same query {count} times',
    repeatedQueryBody: 'They are {shares}.',
    and: ' and ',
    shareOfTransaction: '{count} of the {used} SOQL of the transaction',
    shareOfOrg: '{count} of the {used} SOQL of the org code',
    shareOfPackage: '{count} of the {used} SOQL of package {name}',
    valuesVary: 'Only the values change.',
    repeatedProcedure: '{name} runs {count} times in the same transaction',
    repeatedProcedureBody: 'With everything it launches, it uses {soql} SOQL.',
    unloggedQueries: {
      one: '{count} SOQL of {name} has no line in the log',
      other: '{count} SOQL of {name} have no line in the log'
    },
    unloggedQueriesBody:
      'The native OmniStudio runtime does not log the queries of Data Mappers. The number comes from the jump between two limit counters.',
    silentProcedure: '{name} spent {time} without logging what it did',
    silentProcedureBody:
      'OmniStudio HTTP Actions write no callout line and do not add to the counter in the log. Check whether the procedure calls a service.',
    repeatedWrite: '{name} is written {count} times',
    repeatedWriteBody: 'Each write runs the automation of the object again.',
    repeatedPublish: '{name} is published {count} times',
    repeatedPublishBody: 'A single publish can take a list with all the events.',
    limit: '{metric}: {percent} of the limit',
    limitOfPackage: '{metric}: {percent} of the limit of package {name}',
    limitBody: '{used} of {limit}.'
  },
  inspector: {
    label: 'Details',
    close: 'Close the details',
    back: 'Back to the findings',
    ownUse: 'Own use',
    ownUseOrg: 'Own use, in the limits of the org',
    ownUsePackage: 'Own use, in the limits of package {name}',
    nothingUsed: 'No use recorded.',
    estimated: 'estimated',
    inferred: '{value} inferred',
    inside: 'Inside it',
    callers: 'What calls it',
    callees: 'What it calls, with the total {lens}',
    details: {
      soql: 'SOQL queries',
      sosl: 'SOSL searches',
      dml: 'Writes',
      received: 'Operations received',
      callout: 'Callouts',
      method: 'Methods',
      triggerEvent: 'Trigger events',
      flowElement: 'Flow elements',
      subflow: 'Subflows',
      validationRule: 'Validation rules'
    },
    rows: { one: '{count} row', other: '{count} rows' },
    uncounted: 'custom metadata, uses no limit',
    countsOneRow: 'COUNT() uses 1 row of the limit',
    countsTo: 'counts toward {name}',
    someCountTo: { one: '{count} counts toward {name}', other: '{count} count toward {name}' },
    noText: 'No text in the log',
    file: '{size}, {events}',
    events: { one: '{count} event', other: '{count} events' }
  },
  notices: {
    label: 'About this log',
    truncated: {
      short: 'Log truncated, totals may be partial',
      text: 'The log is truncated. The totals may be incomplete.'
    },
    noMethods: {
      short: 'No methods: APEX_CODE at {level}',
      text: 'APEX_CODE is at {level}. Methods only show from FINE up.'
    },
    noEnqueue: {
      short: 'Jobs may lack a name: SYSTEM at {level}',
      text: 'SYSTEM is at {level}. The lines that queue jobs only show from FINE up, so a job may have no name.'
    },
    noLimits: {
      short: 'No limit counters',
      text: 'The log has no limit counters, so there is no share of the limits and nothing can be inferred.'
    }
  }
};
