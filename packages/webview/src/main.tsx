import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getMessages, type Messages } from './i18n';
import type { OrgItem, ApexLogRow } from '@alv/protocol/types';
import type { ExtensionToWebviewMessage, WebviewToExtensionMessage } from '@alv/protocol/messages';
import { bucketQueryLength } from '@alv/protocol/telemetryBuckets';
import {
  DEFAULT_LOGS_COLUMNS_CONFIG,
  normalizeLogsColumnsConfig,
  type LogsColumnKey,
  type NormalizedLogsColumnsConfig
} from '@alv/protocol/logsColumns';
import { Toolbar } from './components/Toolbar';
import { LogsStatusStrip } from './components/LogsStatusStrip';
import { LogsTable } from './components/LogsTable';
import { Button } from './components/ui/button';
import type { VsCodeWebviewApi, MessageBus } from './vscodeApi';
import { getDefaultMessageBus, getDefaultVsCodeApi } from './vscodeApi';
import type { LogHeadMap } from './components/LogsTable';

type SortKey = Exclude<LogsColumnKey, 'match'>;

const SEARCH_QUERY_DEBOUNCE_MS = 300;

interface BodySearchResult {
  query: string;
  logIds: Set<string>;
  snippets: Record<string, { text: string; ranges: [number, number][] }>;
  pendingCount: number;
}

const NO_BODY_MATCHES: BodySearchResult = { query: '', logIds: new Set(), snippets: {}, pendingCount: 0 };

function normalizeSearchQuery(value: string): string {
  return value.trim().toLowerCase();
}

interface LogsUiState {
  query: string;
  filterUser: string;
  filterOperation: string;
  filterStatus: string;
  errorsOnly: boolean;
  sortBy: SortKey;
  sortDir: 'asc' | 'desc';
}

function buildReadyMessage(): WebviewToExtensionMessage {
  const content = document.querySelector('meta[name="alv-mount-sequence"]')?.getAttribute('content');
  const mountSequence = content ? Number.parseInt(content, 10) : Number.NaN;
  return Number.isInteger(mountSequence) && mountSequence >= 0 ? { type: 'ready', mountSequence } : { type: 'ready' };
}

function readInitialUiState(vscode: VsCodeWebviewApi<WebviewToExtensionMessage>): LogsUiState {
  const raw = vscode.getState<Partial<LogsUiState>>() ?? {};
  const sortBy = raw.sortBy;
  return {
    query: typeof raw.query === 'string' ? raw.query : '',
    filterUser: typeof raw.filterUser === 'string' ? raw.filterUser : '',
    filterOperation: typeof raw.filterOperation === 'string' ? raw.filterOperation : '',
    filterStatus: typeof raw.filterStatus === 'string' ? raw.filterStatus : '',
    errorsOnly: raw.errorsOnly === true,
    sortBy:
      sortBy === 'user' ||
      sortBy === 'application' ||
      sortBy === 'operation' ||
      sortBy === 'time' ||
      sortBy === 'duration' ||
      sortBy === 'status' ||
      sortBy === 'size'
        ? sortBy
        : 'time',
    sortDir: raw.sortDir === 'asc' ? 'asc' : 'desc'
  };
}

export interface LogsAppProps {
  vscode?: VsCodeWebviewApi<WebviewToExtensionMessage>;
  messageBus?: MessageBus;
}

export function LogsApp({
  vscode = getDefaultVsCodeApi<WebviewToExtensionMessage>(),
  messageBus = getDefaultMessageBus()
}: LogsAppProps = {}) {
  const [initialUiState] = useState<LogsUiState>(() => readInitialUiState(vscode));
  const initialUiStateRef = useRef<LogsUiState>(initialUiState);
  const [locale, setLocale] = useState('en');
  const [t, setT] = useState<Messages>(() => getMessages('en'));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [warning, setWarning] = useState<string | undefined>(undefined);
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<string | undefined>(undefined);

  const [rows, setRows] = useState<ApexLogRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [logHead, setLogHead] = useState<LogHeadMap>({});
  const [errorScanStatus, setErrorScanStatus] = useState<{
    state: 'idle' | 'running';
    processed: number;
    total: number;
    errorsFound: number;
  }>({
    state: 'idle',
    processed: 0,
    total: 0,
    errorsFound: 0
  });
  const [bodySearch, setBodySearch] = useState<BodySearchResult>(NO_BODY_MATCHES);
  const selectedOrgRef = useRef<string | undefined>(undefined);
  // Row actions resolve the selected org when they run, so rows of the previous org must not stay clickable.
  const showOrg = (next: string | undefined) => {
    if (next && selectedOrgRef.current && next !== selectedOrgRef.current) {
      setRows([]);
      setHasMore(false);
      setLogHead({});
      setBodySearch(NO_BODY_MATCHES);
    }
    selectedOrgRef.current = next ?? selectedOrgRef.current;
    setSelectedOrg(next);
  };
  const [fullLogSearchEnabled, setFullLogSearchEnabled] = useState(false);
  const [logsColumns, setLogsColumns] = useState<NormalizedLogsColumnsConfig>(DEFAULT_LOGS_COLUMNS_CONFIG);
  const queryRef = useRef(initialUiState.query);
  const searchPostTimerRef = useRef<number | undefined>(undefined);
  const lastPostedSearchRef = useRef<string | undefined>(undefined);
  const [searchStatus, setSearchStatus] = useState<'idle' | 'loading'>('idle');
  const lastTrackedSearchRef = useRef<string | undefined>(undefined);
  const lastTrackedFilterStateRef = useRef<string | undefined>(undefined);

  // Search + filters
  const [query, setQueryState] = useState(initialUiStateRef.current.query);
  const [filterUser, setFilterUser] = useState(initialUiStateRef.current.filterUser);
  const [filterOperation, setFilterOperation] = useState(initialUiStateRef.current.filterOperation);
  const [filterStatus, setFilterStatus] = useState(initialUiStateRef.current.filterStatus);
  const [errorsOnly, setErrorsOnly] = useState(initialUiStateRef.current.errorsOnly);

  // Sorting
  const [sortBy, setSortBy] = useState<SortKey>(initialUiStateRef.current.sortBy);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialUiStateRef.current.sortDir);

  const onColumnsConfigChange = useCallback(
    (updater: (prev: NormalizedLogsColumnsConfig) => NormalizedLogsColumnsConfig, options?: { persist?: boolean }) => {
      setLogsColumns(prev => {
        const next = updater(prev);
        if (options?.persist === false) {
          return next;
        }
        if (messageBus) {
          vscode.postMessage({ type: 'setLogsColumns', value: next });
        }
        return next;
      });
    },
    [messageBus, vscode]
  );

  useEffect(() => {
    if (!messageBus) {
      vscode.postMessage(buildReadyMessage());
      return;
    }
    const onMsg = (event: MessageEvent) => {
      const msg = event.data as ExtensionToWebviewMessage;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      switch (msg.type) {
        case 'loading':
          setLoading(!!msg.value);
          break;
        case 'error':
          setError(msg.message);
          break;
        case 'warning':
          setWarning(msg.message);
          break;
        case 'init':
          setLocale(msg.locale);
          setT(getMessages(msg.locale));
          setFullLogSearchEnabled(!!msg.fullLogSearchEnabled);
          if (msg.logsColumns) {
            setLogsColumns(normalizeLogsColumnsConfig(msg.logsColumns));
          }
          break;
        case 'logsColumns':
          setLogsColumns(normalizeLogsColumnsConfig(msg.value));
          break;
        case 'logs':
          setRows(msg.data || []);
          setHasMore(!!msg.hasMore);
          setError(undefined);
          break;
        case 'appendLogs':
          setRows(prev => [...prev, ...(msg.data || [])]);
          setHasMore(!!msg.hasMore);
          break;
        case 'logHead':
          setLogHead(prev => ({
            ...prev,
            [msg.logId]: {
              ...prev[msg.logId],
              ...(msg.hasErrors !== undefined ? { hasErrors: msg.hasErrors } : {}),
              ...(msg.primaryReason !== undefined ? { primaryReason: msg.primaryReason } : {}),
              ...(msg.reasons !== undefined ? { reasons: msg.reasons } : {})
            }
          }));
          break;
        case 'errorScanStatus':
          setErrorScanStatus({
            state: msg.state,
            processed: msg.processed,
            total: msg.total,
            errorsFound: msg.errorsFound
          });
          break;
        case 'searchMatches': {
          const target = normalizeSearchQuery(msg.query ?? '');
          if (target !== normalizeSearchQuery(queryRef.current)) {
            break;
          }
          setBodySearch({
            query: target,
            logIds: new Set(Array.isArray(msg.logIds) ? msg.logIds.filter(Boolean) : []),
            snippets: msg.snippets && typeof msg.snippets === 'object' ? msg.snippets : {},
            pendingCount: Array.isArray(msg.pendingLogIds) ? msg.pendingLogIds.filter(Boolean).length : 0
          });
          break;
        }
        case 'searchStatus':
          setSearchStatus(msg.state === 'loading' ? 'loading' : 'idle');
          break;
        case 'orgs':
          setOrgs(msg.data || []);
          showOrg(msg.selected);
          break;
      }
    };
    messageBus.addEventListener('message', onMsg as EventListener);
    vscode.postMessage(buildReadyMessage());
    return () => messageBus.removeEventListener('message', onMsg as EventListener);
  }, [messageBus, vscode]);

  useEffect(() => () => window.clearTimeout(searchPostTimerRef.current), []);

  const postSearchQuery = useCallback(
    (value: string) => {
      window.clearTimeout(searchPostTimerRef.current);
      if (!messageBus || value === lastPostedSearchRef.current) {
        return;
      }
      lastPostedSearchRef.current = value;
      vscode.postMessage({ type: 'searchQuery', value });
    },
    [messageBus, vscode]
  );

  // VS Code restores the search text into the webview, but a restarted extension host starts without it.
  useEffect(() => {
    if (queryRef.current.trim()) {
      postSearchQuery(queryRef.current);
    }
  }, [postSearchQuery]);

  const updateQuery = useCallback(
    (value: string) => {
      const next = value ?? '';
      queryRef.current = next;
      if (!next.trim()) {
        postSearchQuery(next);
      } else {
        window.clearTimeout(searchPostTimerRef.current);
        searchPostTimerRef.current = window.setTimeout(() => postSearchQuery(next), SEARCH_QUERY_DEBOUNCE_MS);
      }
      setQueryState(next);
    },
    [postSearchQuery]
  );

  const rerunSearch = useCallback(() => {
    lastPostedSearchRef.current = undefined;
    postSearchQuery(queryRef.current);
  }, [postSearchQuery]);

  useEffect(() => {
    vscode.setState({
      query,
      filterUser,
      filterOperation,
      filterStatus,
      errorsOnly,
      sortBy,
      sortDir
    } satisfies LogsUiState);
  }, [errorsOnly, filterOperation, filterStatus, filterUser, query, sortBy, sortDir, vscode]);

  useEffect(() => {
    if (!messageBus) {
      return;
    }
    const normalized = query.trim();
    const previousTracked = lastTrackedSearchRef.current;
    const timeout = window.setTimeout(() => {
      if (!normalized) {
        if (!previousTracked) {
          lastTrackedSearchRef.current = '';
          return;
        }
        vscode.postMessage({ type: 'trackLogsSearch', outcome: 'cleared' });
        lastTrackedSearchRef.current = '';
        return;
      }

      const nextTracked = normalized.toLowerCase();
      if (previousTracked === nextTracked) {
        return;
      }
      const queryLength = bucketQueryLength(normalized);
      if (queryLength === '0') {
        return;
      }

      vscode.postMessage({
        type: 'trackLogsSearch',
        outcome: 'searched',
        queryLength
      });
      lastTrackedSearchRef.current = nextTracked;
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [messageBus, query, vscode]);

  useEffect(() => {
    if (!messageBus) {
      return;
    }
    const rawState = JSON.stringify({
      filterUser,
      filterOperation,
      filterStatus,
      errorsOnly
    });
    const previousTracked = lastTrackedFilterStateRef.current;
    if (previousTracked === undefined) {
      lastTrackedFilterStateRef.current = rawState;
      return;
    }
    if (previousTracked === rawState) {
      return;
    }

    const hasUser = Boolean(filterUser);
    const hasOperation = Boolean(filterOperation);
    const hasStatus = Boolean(filterStatus);
    const activeCount = [hasUser, hasOperation, hasStatus, errorsOnly].filter(Boolean).length;

    vscode.postMessage({
      type: 'trackLogsFilter',
      outcome: activeCount === 0 ? 'cleared' : 'changed',
      hasUser,
      hasOperation,
      hasStatus,
      hasCodeUnit: false,
      errorsOnly,
      activeCount
    });
    lastTrackedFilterStateRef.current = rawState;
  }, [errorsOnly, filterOperation, filterStatus, filterUser, messageBus, vscode]);

  const onRefresh = () => {
    vscode.postMessage({ type: 'refresh' });
  };
  const onDownloadAllLogs = () => {
    vscode.postMessage({ type: 'downloadAllLogs' });
  };
  const onClearLogs = (scope: 'all' | 'mine') => {
    vscode.postMessage({ type: 'clearLogs', scope });
  };
  const onSelectOrg = (v: string) => {
    showOrg(v);
    setLoading(true);
    vscode.postMessage({ type: 'selectOrg', target: v });
  };
  const onOpenDebugFlags = () => vscode.postMessage({ type: 'openDebugFlags' });
  const onOpen = (logId: string) => vscode.postMessage({ type: 'openLog', logId });
  const onReplay = (logId: string) => vscode.postMessage({ type: 'replay', logId });
  const onLoadMore = () => hasMore && vscode.postMessage({ type: 'loadMore' });

  const onSort = (key: SortKey) => {
    if (key === sortBy) {
      setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      // sensible defaults
      setSortDir(key === 'time' || key === 'size' || key === 'duration' ? 'desc' : 'asc');
    }
  };

  const clearFilters = () => {
    setFilterUser('');
    setFilterOperation('');
    setFilterStatus('');
  };

  // Compute filter options
  const users = useMemo(() => Array.from(new Set(rows.map(r => r.LogUser?.Name || ''))).filter(Boolean), [rows]);
  const operations = useMemo(() => Array.from(new Set(rows.map(r => r.Operation || ''))).filter(Boolean), [rows]);
  const statuses = useMemo(() => Array.from(new Set(rows.map(r => r.Status || ''))).filter(Boolean), [rows]);

  const normalizedQuery = normalizeSearchQuery(query);
  const bodyMatches = bodySearch.query === normalizedQuery ? bodySearch : NO_BODY_MATCHES;

  // Apply search + filters + sorting
  const filteredRows = useMemo(() => {
    const items = rows.filter(r => {
      if (filterUser && (r.LogUser?.Name || '') !== filterUser) {
        return false;
      }
      if (filterOperation && r.Operation !== filterOperation) {
        return false;
      }
      if (filterStatus && r.Status !== filterStatus) {
        return false;
      }
      if (errorsOnly && logHead[r.Id]?.hasErrors !== true) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }
      const metadataHaystack = [
        r.LogUser?.Name || '',
        r.Application || '',
        r.Operation || '',
        r.Status || '',
        String(r.LogLength || '')
      ]
        .join(' ')
        .toLowerCase();
      if (metadataHaystack.includes(normalizedQuery)) {
        return true;
      }
      if (bodyMatches.logIds.has(r.Id)) {
        return true;
      }
      return false;
    });

    const compare = (a: ApexLogRow, b: ApexLogRow) => {
      let cmp = 0;
      switch (sortBy) {
        case 'user':
          cmp = (a.LogUser?.Name || '').localeCompare(b.LogUser?.Name || '');
          break;
        case 'application':
          cmp = (a.Application || '').localeCompare(b.Application || '');
          break;
        case 'operation':
          cmp = (a.Operation || '').localeCompare(b.Operation || '');
          break;
        case 'time':
          cmp = new Date(a.StartTime).getTime() - new Date(b.StartTime).getTime();
          break;
        case 'duration':
          cmp = (a.DurationMilliseconds || 0) - (b.DurationMilliseconds || 0);
          break;
        case 'status':
          cmp = (a.Status || '').localeCompare(b.Status || '');
          break;
        case 'size':
          cmp = (a.LogLength || 0) - (b.LogLength || 0);
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    };

    return items.slice().sort(compare);
  }, [
    rows,
    normalizedQuery,
    filterUser,
    filterOperation,
    filterStatus,
    errorsOnly,
    sortBy,
    sortDir,
    logHead,
    bodyMatches
  ]);

  const searchLoading = searchStatus === 'loading';
  const pendingLogCount = bodyMatches.pendingCount;
  const searchMessage = useMemo(() => {
    if (searchLoading) {
      return t.searchPreparing ?? t.loading;
    }
    if (pendingLogCount <= 0) {
      return undefined;
    }
    const template =
      pendingLogCount === 1
        ? (t.searchPending ?? 'Waiting for {count} log to finish downloading…')
        : (t.searchPendingPlural ?? 'Waiting for {count} logs to finish downloading…');
    return template.replace('{count}', String(pendingLogCount));
  }, [pendingLogCount, searchLoading, t]);

  const hasFilters = Boolean(query.trim() || filterUser || filterOperation || filterStatus || errorsOnly);
  const errorScanMessage = useMemo(() => {
    if (errorScanStatus.state !== 'running') {
      return undefined;
    }
    const template =
      t.filters?.scanningErrorsProgress ?? 'Scanning logs for errors… ({processed}/{total}, found: {errorsFound})';
    if (errorScanStatus.total <= 0) {
      return t.filters?.scanningErrors ?? 'Scanning logs for errors…';
    }
    return template
      .replace('{processed}', String(errorScanStatus.processed))
      .replace('{total}', String(errorScanStatus.total))
      .replace('{errorsFound}', String(errorScanStatus.errorsFound));
  }, [errorScanStatus, t]);
  const noLogsMessage = errorsOnly && errorScanStatus.state === 'running' ? (errorScanMessage ?? t.noLogs) : t.noLogs;
  const emptyMessage = !loading && filteredRows.length === 0 ? noLogsMessage : undefined;

  return (
    <div className="relative flex h-screen min-h-[120px] flex-col overflow-y-auto bg-background text-sm text-foreground">
      <Toolbar
        loading={loading}
        onRefresh={onRefresh}
        onDownloadAllLogs={onDownloadAllLogs}
        onClearLogs={onClearLogs}
        onOpenDebugFlags={onOpenDebugFlags}
        t={t}
        orgs={orgs}
        selectedOrg={selectedOrg}
        onSelectOrg={onSelectOrg}
        query={query}
        onQueryChange={updateQuery}
        onSearchRerun={rerunSearch}
        users={users}
        operations={operations}
        statuses={statuses}
        filterUser={filterUser}
        filterOperation={filterOperation}
        filterStatus={filterStatus}
        errorsOnly={errorsOnly}
        onFilterUserChange={setFilterUser}
        onFilterOperationChange={setFilterOperation}
        onFilterStatusChange={setFilterStatus}
        onErrorsOnlyChange={setErrorsOnly}
        onClearFilters={clearFilters}
        columnsConfig={logsColumns}
        fullLogSearchEnabled={fullLogSearchEnabled}
        onColumnsConfigChange={onColumnsConfigChange}
      />
      <LogsStatusStrip
        t={t}
        loading={loading}
        error={error}
        warning={warning}
        searchLoading={searchLoading}
        searchMessage={searchMessage}
        scanMessage={errorScanMessage === emptyMessage ? undefined : errorScanMessage}
      />
      <LogsTable
        rows={filteredRows}
        logHead={logHead}
        t={t}
        onOpen={onOpen}
        onReplay={onReplay}
        locale={locale}
        sortBy={sortBy}
        sortDir={sortDir}
        onSort={onSort}
        matchSnippets={bodyMatches.snippets}
        fullLogSearchEnabled={fullLogSearchEnabled}
        hasSearchText={Boolean(normalizedQuery)}
        columnsConfig={logsColumns}
        onColumnsConfigChange={onColumnsConfigChange}
        emptyMessage={emptyMessage}
      />
      {hasMore && (
        <div className="flex shrink-0 justify-center border-t border-border px-3 py-1">
          <Button type="button" size="sm" variant="secondary" onClick={onLoadMore} disabled={loading}>
            {hasFilters ? (t.loadMoreFiltered ?? t.loadMore ?? 'Load more results') : (t.loadMore ?? 'Load more logs')}
          </Button>
        </div>
      )}
    </div>
  );
}

export function mountLogsApp(
  container: HTMLElement,
  options: { vscode?: VsCodeWebviewApi<WebviewToExtensionMessage>; messageBus?: MessageBus } = {}
) {
  const root = createRoot(container);
  const messageBus = options.messageBus ?? getDefaultMessageBus();
  root.render(
    <LogsApp vscode={options.vscode ?? getDefaultVsCodeApi<WebviewToExtensionMessage>()} messageBus={messageBus} />
  );
  return root;
}

if (typeof document !== 'undefined') {
  const host = document.getElementById('root');
  if (host) {
    mountLogsApp(host);
  }
}
