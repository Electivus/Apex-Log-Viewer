import type { ExecutionMapMessages } from './executionMap';

export const executionMapPtBR: ExecutionMapMessages = {
  title: 'Mapa de execução',
  loading: 'Lendo o log…',
  retry: 'Tentar de novo',
  loadFailed: 'Não foi possível carregar o log: {error}',
  unreadable: 'Este arquivo não parece um log Apex.',
  unreadableHint: 'O mapa precisa do texto de um log de depuração como a Salesforce o escreve.',
  openLog: 'Abrir log',
  views: { label: 'Visão', map: 'Mapa', cascade: 'Cascata', lanes: 'Raias' },
  level: { label: 'Detalhe', entities: 'Entidades', classes: 'Classes' },
  search: {
    label: 'Buscar classe, objeto, flow…',
    clear: 'Limpar busca',
    matches: { one: '{count} resultado', other: '{count} resultados' },
    contains: 'tem {name}'
  },
  gauges: {
    label: 'Limites da transação',
    whose: 'Limites de',
    org: 'Código da org',
    package: 'Pacote {name}',
    used: 'usado',
    of: 'de {limit}',
    shareOfLimit: '{percent} do limite',
    duration: 'duração total',
    noLimit: 'limite fora do log'
  },
  metrics: {
    soql: 'SOQL',
    rows: 'Linhas lidas',
    dml: 'DML',
    dmlRows: 'Linhas DML',
    cpu: 'CPU',
    callouts: 'Callouts',
    future: '@future',
    queue: 'Jobs enfileirados',
    time: 'Tempo'
  },
  longMetrics: {
    soql: 'Consultas SOQL',
    rows: 'Linhas de consulta',
    dml: 'Comandos DML',
    dmlRows: 'Linhas gravadas',
    cpu: 'Tempo de CPU (ms)',
    callouts: 'Callouts',
    future: 'Chamadas @future',
    queue: 'Jobs enfileirados'
  },
  metricOfPackage: '{metric} do {name}',
  kinds: {
    entry: 'Entrada',
    object: 'Objeto',
    ip: 'Integration Procedure',
    callout: 'Callout',
    package: 'Pacote',
    apex: 'Apex',
    flow: 'Flow',
    trigger: 'Trigger',
    validation: 'Validação',
    workflow: 'Workflow',
    platform: 'Plataforma',
    page: 'Página Visualforce',
    platformEvent: 'Platform Event'
  },
  shortKinds: {
    entry: 'Entrada',
    object: 'Objeto',
    ip: 'IP',
    callout: 'Callout',
    package: 'Pacote',
    apex: 'Apex',
    flow: 'Flow',
    trigger: 'Trigger',
    validation: 'Regra',
    workflow: 'Workflow',
    platform: 'Plataforma',
    page: 'Página',
    platformEvent: 'Evento'
  },
  entries: {
    apex: 'Apex',
    rest: 'REST',
    future: 'Future',
    job: 'Job assíncrono',
    queueable: 'Queueable',
    batch: 'Batch',
    scheduled: 'Agendado',
    event: 'Platform Event',
    trigger: 'Trigger',
    anonymous: 'Apex anônimo',
    flow: 'Flow',
    page: 'Página Visualforce'
  },
  dispatches: {
    queueable: 'Queueable',
    batch: 'Batch',
    scheduled: 'Agendado',
    future: 'Future',
    event: 'Platform Event'
  },
  platformUnits: { DuplicateDetector: 'Regras de duplicidade', SLA: 'Processo de SLA' },
  untypedObjects: { Id: 'Objeto dado por Id', SObject: 'Objeto dado como SObject' },
  unnamed: '{kind} sem nome no log',
  rulesOf: 'Regras de {name}',
  workflowOf: 'Workflow de {name}',
  constructorStep: 'construtor',
  errors: { one: '{count} erro', other: '{count} erros' },
  legend: {
    logged: 'no log',
    inferred: 'inferido dos contadores de limite',
    edge: 'em cada seta: chamadas e {lens} dali em diante'
  },
  map: {
    label: { one: 'Mapa com {count} componente', other: 'Mapa com {count} componentes' },
    help: 'As setas do teclado passam de um componente a outro, ou movem o mapa quando o foco está nele. Mais e menos mudam o zoom, 0 ajusta o mapa.',
    zoomIn: 'Aproximar',
    zoomOut: 'Afastar',
    fit: 'Ajustar',
    fitTitle: 'Ajustar o mapa à área visível',
    shareOfUse: '{percent} do gasto',
    inferred: '{value} inferido',
    moreParts: { one: '+{count}', other: '+{count}' },
    single: 'Este log tem um componente só. Nada mais foi chamado.',
    edge: '{from} → {to}: {calls}, {value} de {lens} dali em diante',
    launches: 'Dispara outra transação',
    published: { one: '{count} publicado', other: '{count} publicados' },
    written: { one: 'gravado 1×', other: 'gravado {count}×' },
    runs: { one: '{count} execução', other: '{count} execuções' },
    calls: { one: '{count} chamada', other: '{count} chamadas' },
    openTransaction: 'ir para a transação',
    notLoaded: 'sem log ligado',
    notLinked: 'logs não ligados',
    notLinkedTitle: 'o mapa não liga jobs batch e agendados aos logs deles',
    takenBack: 'não iniciou',
    takenBackTitle: 'o erro fatal desfez este disparo, então o job não iniciou',
    unnamedJob: 'Job não informado no log',
    unnamedFuture: 'Método não informado no log'
  },
  parts: {
    trigger: { one: 'trigger', other: '{count} triggers' },
    flow: { one: 'flow', other: '{count} flows' },
    validation: { one: 'regras', other: 'regras' },
    workflow: { one: 'workflow', other: '{count} workflows' },
    apex: { one: '{count} classe', other: '{count} classes' }
  },
  cascade: {
    label: 'Passos na ordem em que aconteceram',
    step: 'Passo, na ordem em que aconteceu',
    own: 'Próprio',
    inferred: 'Inferido',
    total: 'Com filhos',
    scale: 'Onde foi gasto',
    limit: '{value}, limite {limit}',
    onlySpending: 'Só passos que gastam {lens}',
    via: 'via {names}',
    hidden: {
      one: 'Ficou de fora {count} ramo sem {lens}. Classes que só repassam a chamada aparecem como “via”.',
      other: 'Ficaram de fora {count} ramos sem {lens}. Classes que só repassam a chamada aparecem como “via”.'
    },
    noMatch: 'Nenhum passo com esse nome.',
    empty: 'Nenhum passo gasta {lens}.',
    expand: 'Abrir {name}',
    collapse: 'Fechar {name}'
  },
  lanes: {
    label: 'Componentes ao longo do tempo',
    accumulated: '{lens} acumulado',
    accumulatedTime: 'Onde o tempo foi gasto',
    used: '{used} de {limit}',
    noLimitForTime: 'o tempo não tem limite',
    limit: 'limite {limit}',
    run: '{name}: {value} em {time}'
  },
  cycle: {
    label: 'Ciclo de execução',
    start: 'início',
    of: '{metric} {used} de {limit}',
    noLimits: 'log sem limites',
    byTime: 'ligada só pelo horário',
    byTimeTitle: 'O disparo não tem nome no log, então só a ordem das transações as liga.',
    searching: 'Procurando logs próximos…',
    reading: 'Lendo os logs próximos: {done} de {total}',
    failed: {
      one: 'Não foi possível ler {count} log próximo.',
      other: 'Não foi possível ler {count} logs próximos.'
    },
    omitted: { one: '{count} log próximo ficou de fora.', other: '{count} logs próximos ficaram de fora.' },
    opened: 'log aberto',
    othersFit: 'Outra transação também pode ter disparado esta.',
    toggle: 'Ciclo: {count}',
    missingShort: '{count} sem log ligado',
    missing: {
      one: 'Nenhum log daqui pôde ser ligado a {count} transação disparada.',
      other: 'Nenhum log daqui pôde ser ligado a {count} transações disparadas.'
    },
    download: 'Buscar logs próximos na org',
    downloading: 'Buscando logs próximos…',
    close: 'Fechar o ciclo'
  },
  findings: {
    title: 'O que olhar primeiro',
    toggle: { one: '{count} achado', other: '{count} achados' },
    none: 'Nada chamou atenção nesta transação.',
    severity: { high: 'Alta', mid: 'Média', info: 'Informação' },
    thrownIn: 'Lançado em {name}.',
    thrownMany: '{count} ocorrências, a primeira em {name}.',
    continued: 'A execução seguiu depois do erro.',
    stopped: 'A transação parou aqui.',
    ruleRejected: 'Uma regra de validação rejeitou o registro',
    namedRuleRejected: 'A regra de validação {rule} rejeitou o registro',
    repeatedQuery: '{name} repete a mesma consulta {count} vezes',
    repeatedQueryBody: 'São {shares}.',
    and: ' e ',
    shareOfTransaction: '{count} das {used} SOQL da transação',
    shareOfOrg: '{count} das {used} SOQL do código da org',
    shareOfPackage: '{count} das {used} SOQL do pacote {name}',
    valuesVary: 'Só mudam os valores.',
    repeatedProcedure: '{name} roda {count} vezes na mesma transação',
    repeatedProcedureBody: 'Com tudo o que dispara, consome {soql} SOQL.',
    unloggedQueries: {
      one: '{count} SOQL de {name} não tem linha no log',
      other: '{count} SOQL de {name} não têm linha no log'
    },
    unloggedQueriesBody:
      'O runtime nativo do OmniStudio não registra as consultas dos Data Mappers. O número vem do salto entre dois contadores de limite.',
    silentProcedure: '{name} passou {time} sem registrar o que fazia',
    silentProcedureBody:
      'HTTP Actions do OmniStudio não geram linha de callout nem somam no contador do log. Confira se o procedimento chama algum serviço.',
    repeatedWrite: '{name} é gravado {count} vezes',
    repeatedWriteBody: 'Cada gravação roda de novo a automação do objeto.',
    repeatedPublish: '{name} é publicado {count} vezes',
    repeatedPublishBody: 'Uma só publicação aceita uma lista com todos os eventos.',
    limit: '{metric}: {percent} do limite',
    limitOfPackage: '{metric}: {percent} do limite do pacote {name}',
    limitBody: '{used} de {limit}.'
  },
  inspector: {
    label: 'Detalhes',
    close: 'Fechar os detalhes',
    back: 'Voltar aos achados',
    ownUse: 'Consumo próprio',
    ownUseOrg: 'Consumo próprio, nos limites da org',
    ownUsePackage: 'Consumo próprio, nos limites do pacote {name}',
    nothingUsed: 'Nenhum consumo registrado.',
    estimated: 'estimado',
    inferred: '{value} inferido',
    inside: 'Dentro dele',
    callers: 'Quem chega nele',
    callees: 'O que ele dispara, com o total de {lens}',
    details: {
      soql: 'Consultas SOQL',
      sosl: 'Buscas SOSL',
      dml: 'Gravações',
      received: 'Operações recebidas',
      callout: 'Callouts',
      method: 'Métodos',
      triggerEvent: 'Eventos de trigger',
      flowElement: 'Elementos do flow',
      subflow: 'Subflows',
      validationRule: 'Regras de validação'
    },
    rows: { one: '{count} linha', other: '{count} linhas' },
    uncounted: 'metadado personalizado, não gasta limite',
    countsOneRow: 'COUNT() gasta 1 linha do limite',
    countsTo: 'conta no {name}',
    someCountTo: { one: '{count} conta no {name}', other: '{count} contam no {name}' },
    noText: 'Sem texto no log',
    file: '{size}, {events}',
    events: { one: '{count} evento', other: '{count} eventos' }
  },
  notices: {
    label: 'Sobre este log',
    truncated: {
      short: 'Log truncado, totais talvez parciais',
      text: 'O log está truncado. Os totais podem estar incompletos.'
    },
    noMethods: {
      short: 'Sem métodos: APEX_CODE em {level}',
      text: 'APEX_CODE está em {level}. Os métodos só aparecem a partir de FINE.'
    },
    noEnqueue: {
      short: 'Jobs talvez sem nome: SYSTEM em {level}',
      text: 'SYSTEM está em {level}. As linhas que enfileiram jobs só aparecem a partir de FINE, então um job pode ficar sem nome.'
    },
    noLimits: {
      short: 'Sem contadores de limite',
      text: 'O log não tem contadores de limite. Sem eles não há parte do limite nem consumo inferido.'
    }
  }
};
