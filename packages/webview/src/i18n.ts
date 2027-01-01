import { customLogsEn, customLogsPtBR, type CustomLogsMessages } from './i18n/customLogs';
import { executionMapEn, type ExecutionMapMessages } from './i18n/executionMap';
import { executionMapPtBR } from './i18n/executionMapPtBR';
import { logViewerEn, logViewerPtBR, type LogViewerMessages } from './i18n/logViewer';
import { orgPickerEn, orgPickerPtBR, type OrgPickerMessages } from './i18n/orgPicker';

export type { CustomLogsMessages, ExecutionMapMessages, LogViewerMessages };

export type Messages = {
  refresh: string;
  loading: string;
  warningLabel?: string;
  searchPreparing?: string;
  searchPending?: string;
  searchPendingPlural?: string;
  noLogs: string;
  replay: string;
  loadMore?: string;
  loadMoreFiltered?: string;
  downloadAllLogs?: string;
  logsCleanup?: {
    open: string;
    openTitle: string;
    deleteAll: string;
    deleteMine: string;
  };
  open?: string;
  orgLabel: string;
  defaultOrg: string;
  searchPlaceholder?: string;
  noOrgsDetected: string;
  tail?: {
    start: string;
    stop: string;
    clear: string;
    openLog: string;
    openSelectedLogTitle: string;
    replayDebugger: string;
    replayDebuggerTitle: string;
    searchLivePlaceholder: string;
    debugOnly: string;
    colorize: string;
    debugLevel: string;
    select: string;
    autoScroll: string;
    waiting: string;
    pressStart: string;
    selectDebugLevel: string;
    debugTag?: string;
  };
  filters?: {
    button: string;
    user: string;
    operation: string;
    status: string;
    errorsOnly: string;
    errorDetectedBadge: string;
    scanningErrors: string;
    scanningErrorsProgress: string;
    all: string;
    clear: string;
  };
  columns: {
    user: string;
    application: string;
    operation: string;
    time: string;
    duration: string;
    status: string;
    size: string;
    match?: string;
  };
  logsTable?: {
    label: string;
    actions: string;
  };
  columnsConfig?: {
    button: string;
    title: string;
    subtitle?: string;
    reset: string;
    matchRequiresFullSearch: string;
    moveUp: string;
    moveDown: string;
    resizeColumn?: string;
    matchWhileSearching?: string;
  };
  debugFlags?: {
    open: string;
    openTitle: string;
    org: string;
    specialTargets?: string;
    specialTargetAutomatedProcess?: string;
    specialTargetAutomatedProcessHint?: string;
    specialTargetPlatformIntegration?: string;
    specialTargetPlatformIntegrationHint?: string;
    userSearchLabel: string;
    userSearchPlaceholder: string;
    users: string;
    noUsers: string;
    loadingUsers: string;
    selectTargetHint?: string;
    applyHintNoTarget?: string;
    applyHintNoDebugLevel?: string;
    youBadge?: string;
    aboutLogTypes?: string;
    statusLabel?: string;
    debugLevel: string;
    ttlMinutes: string;
    logType?: string;
    logTypeDeveloperLog?: string;
    logTypeUserDebug?: string;
    logTypeHelper?: string;
    otherLogTypeOverridden?: string;
    otherLogTypeHidden?: string;
    otherLogTypeOnThisTarget?: string;
    otherLogTypeOnMatchedTargets?: string;
    otherLogTypeSwitch?: string;
    apply: string;
    remove: string;
    currentStatus: string;
    selectedTarget?: string;
    statusActive: string;
    statusInactive: string;
    statusMatchedTargets?: string;
    statusActiveTargets?: string;
    statusLevel: string;
    statusExpiration: string;
    statusStart: string;
    statusMixed?: string;
    noStatus: string;
    targetUnavailable?: string;
    ttlHelper: string;
    managerTitle?: string;
    managerSubtitle?: string;
    managerExisting?: string;
    managerNewPlaceholder?: string;
    managerNew?: string;
    managerPreset?: string;
    managerPresetPlaceholder?: string;
    managerApplyPreset?: string;
    managerDeveloperName?: string;
    managerMasterLabel?: string;
    managerLanguage?: string;
    managerSave?: string;
    managerReset?: string;
    managerDelete?: string;
    managerDeleteConfirmPrompt?: string;
    managerDeleteConfirmAction?: string;
    managerDeleteCancel?: string;
    managerValidation?: string;
  };
  customLogs: CustomLogsMessages;
  orgPicker: OrgPickerMessages;
  logViewer: LogViewerMessages;
  executionMap: ExecutionMapMessages;
};

const en: Messages = {
  refresh: 'Refresh',
  loading: 'Loading…',
  warningLabel: 'Warning',
  searchPreparing: 'Preparing search results…',
  searchPending: 'Waiting for {count} log to finish downloading…',
  searchPendingPlural: 'Waiting for {count} logs to finish downloading…',
  noLogs: 'No logs found.',
  replay: 'Apex Replay',
  loadMore: 'Load more logs',
  loadMoreFiltered: 'Load more results',
  downloadAllLogs: 'Download all logs',
  logsCleanup: {
    open: 'Clear logs',
    openTitle: 'Delete Apex logs from the selected org',
    deleteAll: 'Delete all org logs',
    deleteMine: 'Delete my logs'
  },
  open: 'Open',
  orgLabel: 'Org',
  defaultOrg: 'Default Org',
  searchPlaceholder: 'Search logs…',
  noOrgsDetected: 'No orgs detected. Run "sf org list".',
  tail: {
    start: 'Start',
    stop: 'Stop',
    clear: 'Clear',
    openLog: 'Open Log',
    openSelectedLogTitle: 'Open selected log',
    replayDebugger: 'Replay Debugger',
    replayDebuggerTitle: 'Apex Replay Debugger',
    searchLivePlaceholder: 'Search live logs…',
    debugOnly: 'Debug Only',
    colorize: 'Color',
    debugLevel: 'Debug level',
    select: 'Select',
    autoScroll: 'Auto-scroll',
    waiting: 'Waiting for logs…',
    pressStart: 'Press Start to tail logs.',
    selectDebugLevel: 'Select a debug level',
    debugTag: 'debug'
  },
  filters: {
    button: 'Filters',
    user: 'User',
    operation: 'Operation',
    status: 'Status',
    errorsOnly: 'Errors only',
    errorDetectedBadge: 'Error',
    scanningErrors: 'Scanning logs for errors…',
    scanningErrorsProgress: 'Scanning logs for errors… ({processed}/{total}, found: {errorsFound})',
    all: 'All',
    clear: 'Clear filters'
  },
  columns: {
    user: 'User',
    application: 'Application',
    operation: 'Operation',
    time: 'Time',
    duration: 'Duration',
    status: 'Status',
    size: 'Size',
    match: 'Match'
  },
  logsTable: {
    label: 'Apex logs',
    actions: 'Actions'
  },
  columnsConfig: {
    button: 'Columns',
    title: 'Columns',
    subtitle: 'Show/hide and reorder columns',
    reset: 'Reset to defaults',
    matchRequiresFullSearch: 'Requires full log search',
    moveUp: 'Move up',
    moveDown: 'Move down',
    resizeColumn: 'Resize {column}',
    matchWhileSearching: 'Shown while searching'
  },
  debugFlags: {
    open: 'Debug Flags',
    openTitle: 'Open debug flags editor',
    org: 'Org',
    specialTargets: 'Special targets',
    specialTargetAutomatedProcess: 'Automated Process',
    specialTargetAutomatedProcessHint: 'Capture callbacks and system automation logs.',
    specialTargetPlatformIntegration: 'Platform Integration',
    specialTargetPlatformIntegrationHint: 'Capture asynchronous integration callback logs.',
    userSearchLabel: 'Find user',
    userSearchPlaceholder: 'Type name or username…',
    users: 'Active users',
    noUsers: 'No active users found for this query.',
    loadingUsers: 'Loading users…',
    selectTargetHint: 'Select a special target or an active user to inspect and configure debug flags.',
    applyHintNoTarget: 'Select a user or a special target to apply a debug flag.',
    applyHintNoDebugLevel: 'Select a debug level to apply a debug flag.',
    youBadge: 'You',
    aboutLogTypes: 'About log types',
    statusLabel: 'Status',
    debugLevel: 'Debug level',
    ttlMinutes: 'TTL (minutes)',
    logType: 'Log type',
    logTypeDeveloperLog: 'Developer log (DEVELOPER_LOG)',
    logTypeUserDebug: 'User debug (USER_DEBUG)',
    logTypeHelper:
      "Developer logs also capture Apex checkpoints (heap dumps) and are kept for 24 hours. User debug logs are kept for 7 days. When a user has both types active, the developer log's debug level applies. The Developer Console uses the same DEVELOPER_LOG flag, so removing DEVELOPER_LOG here also removes the Console's flag, and the Console creates it again when it opens.",
    otherLogTypeOverridden:
      "A DEVELOPER_LOG trace flag is also active {where} until {expiration}. Salesforce writes each transaction's log at that flag's debug level, so this USER_DEBUG level does not apply until then.",
    otherLogTypeHidden: 'A USER_DEBUG trace flag is active {where} until {expiration}.',
    otherLogTypeOnThisTarget: 'on this target',
    otherLogTypeOnMatchedTargets: 'on {active} of {resolved} matched targets',
    otherLogTypeSwitch: 'Show USER_DEBUG flag',
    apply: 'Apply debug flag',
    remove: 'Remove debug flag',
    currentStatus: 'Current status',
    selectedTarget: 'Selected target',
    statusActive: 'Active',
    statusInactive: 'Inactive',
    statusMatchedTargets: 'Matched targets',
    statusActiveTargets: 'Active flags',
    statusLevel: 'Debug level',
    statusExpiration: 'Expires',
    statusStart: 'Starts',
    statusMixed: 'Mixed',
    noStatus: 'No active {logType} trace flag for this target.',
    targetUnavailable: 'This trace flag target is not available in this org.',
    ttlHelper: 'Default is 30 minutes. Allowed range: 1-1440.',
    managerTitle: 'Debug Level Manager',
    managerSubtitle: 'Create from scratch, apply a preset, or edit an existing DebugLevel field by field.',
    managerExisting: 'Existing DebugLevel',
    managerNewPlaceholder: 'New draft',
    managerNew: 'New',
    managerPreset: 'Preset',
    managerPresetPlaceholder: 'Select a preset',
    managerApplyPreset: 'Apply preset',
    managerDeveloperName: 'DeveloperName',
    managerMasterLabel: 'MasterLabel',
    managerLanguage: 'Language',
    managerSave: 'Save',
    managerReset: 'Reset changes',
    managerDelete: 'Delete',
    managerDeleteConfirmPrompt: 'Delete this DebugLevel from the org?',
    managerDeleteConfirmAction: 'Delete',
    managerDeleteCancel: 'Cancel',
    managerValidation: 'DeveloperName and MasterLabel are required to save a DebugLevel.'
  },
  customLogs: customLogsEn,
  orgPicker: orgPickerEn,
  logViewer: logViewerEn,
  executionMap: executionMapEn
};

const ptBR: Messages = {
  refresh: 'Atualizar',
  loading: 'Carregando…',
  warningLabel: 'Aviso',
  searchPreparing: 'Preparando resultados da busca…',
  searchPending: 'Aguardando o download de {count} log…',
  searchPendingPlural: 'Aguardando o download de {count} logs…',
  noLogs: 'Nenhum log encontrado.',
  replay: 'Apex Replay',
  loadMore: 'Carregar mais logs',
  loadMoreFiltered: 'Carregar mais resultados',
  downloadAllLogs: 'Baixar todos os logs',
  logsCleanup: {
    open: 'Limpar logs',
    openTitle: 'Deletar logs Apex da org selecionada',
    deleteAll: 'Deletar todos os logs da org',
    deleteMine: 'Deletar meus logs'
  },
  open: 'Abrir',
  orgLabel: 'Org',
  defaultOrg: 'Org Padrão',
  searchPlaceholder: 'Buscar logs…',
  noOrgsDetected: 'Nenhuma org detectada. Execute "sf org list".',
  tail: {
    start: 'Iniciar',
    stop: 'Parar',
    clear: 'Limpar',
    openLog: 'Abrir Log',
    openSelectedLogTitle: 'Abrir log selecionado',
    replayDebugger: 'Replay Debugger',
    replayDebuggerTitle: 'Apex Replay Debugger',
    searchLivePlaceholder: 'Buscar logs em tempo real…',
    debugOnly: 'Somente USER_DEBUG',
    colorize: 'Colorir saída',
    debugLevel: 'Nível de depuração',
    select: 'Selecionar',
    autoScroll: 'Rolagem automática',
    waiting: 'Aguardando logs…',
    pressStart: 'Pressione Iniciar para acompanhar os logs.',
    selectDebugLevel: 'Selecione um nível de depuração',
    debugTag: 'debug'
  },
  filters: {
    button: 'Filtros',
    user: 'Usuário',
    operation: 'Operação',
    status: 'Status',
    errorsOnly: 'Somente erros',
    errorDetectedBadge: 'Erro',
    scanningErrors: 'Analisando logs em busca de erros…',
    scanningErrorsProgress: 'Analisando logs em busca de erros… ({processed}/{total}, encontrados: {errorsFound})',
    all: 'Todos',
    clear: 'Limpar filtros'
  },
  columns: {
    user: 'Usuário',
    application: 'Aplicação',
    operation: 'Operação',
    time: 'Tempo',
    duration: 'Duração',
    status: 'Status',
    size: 'Tamanho',
    match: 'Trecho'
  },
  logsTable: {
    label: 'Logs Apex',
    actions: 'Ações'
  },
  columnsConfig: {
    button: 'Colunas',
    title: 'Colunas',
    subtitle: 'Mostrar/ocultar e reordenar colunas',
    reset: 'Restaurar padrão',
    matchRequiresFullSearch: 'Requer busca completa',
    moveUp: 'Mover para cima',
    moveDown: 'Mover para baixo',
    resizeColumn: 'Redimensionar {column}',
    matchWhileSearching: 'Exibida durante a busca'
  },
  debugFlags: {
    open: 'Debug Flags',
    openTitle: 'Abrir editor de debug flags',
    org: 'Org',
    specialTargets: 'Alvos especiais',
    specialTargetAutomatedProcess: 'Automated Process',
    specialTargetAutomatedProcessHint: 'Capture logs de callbacks e automações do sistema.',
    specialTargetPlatformIntegration: 'Platform Integration',
    specialTargetPlatformIntegrationHint: 'Capture logs de callbacks assíncronos de integração.',
    userSearchLabel: 'Buscar usuário',
    userSearchPlaceholder: 'Digite nome ou username…',
    users: 'Usuários ativos',
    noUsers: 'Nenhum usuário ativo encontrado para esta busca.',
    loadingUsers: 'Carregando usuários…',
    selectTargetHint: 'Selecione um alvo especial ou um usuário ativo para inspecionar e configurar debug flags.',
    applyHintNoTarget: 'Selecione um usuário ou um alvo especial para aplicar a debug flag.',
    applyHintNoDebugLevel: 'Selecione um nível de depuração para aplicar a debug flag.',
    youBadge: 'Você',
    aboutLogTypes: 'Sobre os tipos de log',
    statusLabel: 'Status',
    debugLevel: 'Nível de depuração',
    ttlMinutes: 'TTL (minutos)',
    logType: 'Tipo de log',
    logTypeDeveloperLog: 'Log de desenvolvedor (DEVELOPER_LOG)',
    logTypeUserDebug: 'Depuração de usuário (USER_DEBUG)',
    logTypeHelper:
      'Logs de desenvolvedor também capturam checkpoints do Apex (heap dumps) e são mantidos por 24 horas. Os logs de depuração de usuário são mantidos por 7 dias. Se o usuário tiver os dois tipos ativos, vale o nível de depuração do log de desenvolvedor. O Developer Console usa a mesma flag DEVELOPER_LOG: remover DEVELOPER_LOG aqui também remove a flag do Console, e o Console a cria de novo ao ser aberto.',
    otherLogTypeOverridden:
      'Uma trace flag DEVELOPER_LOG também está ativa {where} até {expiration}. O Salesforce grava o log de cada transação com o nível de depuração dessa flag, então este nível USER_DEBUG não se aplica até lá.',
    otherLogTypeHidden: 'Uma trace flag USER_DEBUG está ativa {where} até {expiration}.',
    otherLogTypeOnThisTarget: 'neste alvo',
    otherLogTypeOnMatchedTargets: 'em {active} de {resolved} alvos correspondentes',
    otherLogTypeSwitch: 'Mostrar flag USER_DEBUG',
    apply: 'Aplicar debug flag',
    remove: 'Remover debug flag',
    currentStatus: 'Status atual',
    selectedTarget: 'Alvo selecionado',
    statusActive: 'Ativa',
    statusInactive: 'Inativa',
    statusMatchedTargets: 'Alvos correspondentes',
    statusActiveTargets: 'Flags ativas',
    statusLevel: 'Nível de depuração',
    statusExpiration: 'Expira em',
    statusStart: 'Inicia em',
    statusMixed: 'Misto',
    noStatus: 'Nenhuma trace flag {logType} ativa para este alvo.',
    targetUnavailable: 'Este alvo de trace flag não está disponível nesta org.',
    ttlHelper: 'Padrão de 30 minutos. Faixa permitida: 1-1440.',
    managerTitle: 'Gerenciador de DebugLevel',
    managerSubtitle: 'Crie do zero, aplique um preset ou edite um DebugLevel existente campo por campo.',
    managerExisting: 'DebugLevel existente',
    managerNewPlaceholder: 'Novo rascunho',
    managerNew: 'Novo',
    managerPreset: 'Preset',
    managerPresetPlaceholder: 'Selecione um preset',
    managerApplyPreset: 'Aplicar preset',
    managerDeveloperName: 'DeveloperName',
    managerMasterLabel: 'MasterLabel',
    managerLanguage: 'Language',
    managerSave: 'Salvar',
    managerReset: 'Restaurar alterações',
    managerDelete: 'Excluir',
    managerDeleteConfirmPrompt: 'Excluir este DebugLevel da org?',
    managerDeleteConfirmAction: 'Excluir',
    managerDeleteCancel: 'Cancelar',
    managerValidation: 'DeveloperName e MasterLabel são obrigatórios para salvar um DebugLevel.'
  },
  customLogs: customLogsPtBR,
  orgPicker: orgPickerPtBR,
  logViewer: logViewerPtBR,
  executionMap: executionMapPtBR
};

export function getMessages(locale?: string): Messages {
  const norm = (locale || 'en').toLowerCase();
  if (norm === 'pt-br' || norm.startsWith('pt-br')) {
    return ptBR;
  }
  if (norm === 'pt' || norm.startsWith('pt')) {
    return ptBR;
  }
  return en;
}
