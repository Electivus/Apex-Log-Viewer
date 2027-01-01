import { constants as fsConstants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Connection } from '@jsforce/jsforce-node';

import { unwrapSalesforceProxyError } from './salesforceProxy.js';
import type {
  CoreDoctorResult,
  DebugLevelCreateParams,
  DebugLevelDeleteParams,
  DebugLevelFields,
  DebugLevelGetParams,
  DebugLevelListParams,
  DebugLevelUpdateParams,
  DebugLevelWriteResult,
  DoctorCheck,
  DoctorParams,
  LogsDeleteParams,
  LogsDeleteResult,
  LogsListParams,
  LogsReadParams,
  LogsResolveParams,
  LogsSyncParams,
  LogsStatusParams,
  LogsTriageParams,
  OrgAuth,
  OrgAuthParams,
  OrgListItem,
  OrgListParams,
  OrgResolveParams,
  OrgResolveResult,
  RuntimeDebugLevelRecord,
  RuntimeLogRow,
  RuntimeLogTriageSummary,
  ToolingQueryParams,
  ToolingQueryResult,
  ToolingRequestGetParams,
  TraceFlagApplyParams,
  TraceFlagApplyResult,
  TraceFlagLogType,
  TraceFlagOtherLogTypeStatus,
  TraceFlagRemoveParams,
  TraceFlagRemoveResult,
  TraceFlagStatusParams,
  TraceFlagTarget,
  TraceFlagTargetStatus,
  UserRecord,
  UserSearchParams,
  UserSearchResult
} from './contracts.js';
import { DEFAULT_TRACE_FLAG_LOG_TYPE, TRACE_FLAG_LOG_TYPES } from './contracts.js';
import { createCustomLogApi, type CaptureRunEvent, type CustomLogEnv } from './customLogs/api.js';
import type {
  CustomLogCaptureParams,
  CustomLogCaptureResult,
  CustomLogCaptureUpdate,
  CustomLogEntryParams,
  CustomLogGetParams,
  CustomLogListParams,
  CustomLogSourcesParams
} from './customLogs/contracts.js';
import { queryData, toolingQuery } from './dataQuery.js';
import { AlvError, abortError, awaitWithAbort, throwIfAborted } from './errors.js';
import {
  ApexLogLifecycleError,
  createApexLogLifecycle,
  type ApexLogCallOptions,
  type ApexLogLifecycle,
  type ApexLogRemote,
  type ReadApexLogRequest,
  type ReadApexLogResult,
  type StoredApexLogBody
} from './logLifecycle.js';
import {
  createOrgSessions,
  createSessionConnection,
  renewalFailureOf,
  resolveTargetOrg,
  type OrgAuthSource,
  type OrgSessions,
  type SourceOrg
} from './orgSessions.js';
import { escapeSoqlLikeLiteral, escapeSoqlLiteral, isSalesforceId, normalizeSoqlDateTimeLiteral } from './soql.js';

export { AlvError, awaitWithAbort };

export type CoreCallOptions = {
  signal?: AbortSignal;
};

export type LogSyncProgress = {
  /** `listing` while log rows are read from the org; `saving` while each listed log is stored locally. */
  phase: 'listing' | 'saving';
  /** Rows listed so far, or logs saved so far, failed ones included. */
  completed: number;
  /** The number of logs to save, once the listing has ended. */
  total?: number;
};

export type LogSyncCallOptions = CoreCallOptions & {
  /** The listing count, then each saved log. A callback that throws is ignored. */
  onProgress?: (progress: LogSyncProgress) => void;
};

export type CaptureCallOptions = CoreCallOptions & {
  /** Every state change and every durable batch of the capture. */
  onUpdate?: (update: CustomLogCaptureUpdate) => void;
};

export type CoreInstrumentation = {
  onCall?: (event: {
    method: string;
    outcome: 'ok' | 'error' | 'cancelled';
    durationMs: number;
    error?: unknown;
  }) => void;
  /**
   * One `start` and one `end` per capture run, not per caller. `customLog.capture` lasts as long as
   * the stream does, so it is not timed as one `onCall`.
   */
  onCapture?: (event: CaptureRunEvent) => void;
};

const DEFAULT_API_VERSION = '63.0';
const APEX_LOG_ID_REGEX = /^07L[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;
const DEBUG_LEVEL_FIELDS =
  'Id, DeveloperName, Language, MasterLabel, Workflow, Validation, Callout, ApexCode, ApexProfiling, ' +
  'Visualforce, System, Database, Wave, Nba, DataAccess';
const DEBUG_LEVEL_API_FIELDS: Record<keyof DebugLevelFields, string> = {
  developerName: 'DeveloperName',
  masterLabel: 'MasterLabel',
  language: 'Language',
  workflow: 'Workflow',
  validation: 'Validation',
  callout: 'Callout',
  apexCode: 'ApexCode',
  apexProfiling: 'ApexProfiling',
  visualforce: 'Visualforce',
  system: 'System',
  database: 'Database',
  wave: 'Wave',
  nba: 'Nba',
  dataAccess: 'DataAccess'
};
const DEBUG_LEVEL_CREATE_DEFAULTS = {
  language: 'en_US',
  workflow: 'INFO',
  validation: 'INFO',
  callout: 'INFO',
  apexCode: 'DEBUG',
  apexProfiling: 'INFO',
  visualforce: 'INFO',
  system: 'DEBUG',
  database: 'INFO',
  wave: 'INFO',
  nba: 'INFO',
  dataAccess: 'INFO'
};
const AUTOMATED_PROCESS_USER_TYPE = 'AutomatedProcess';
const PLATFORM_INTEGRATION_USER_TYPE = 'CloudIntegrationUser';

type JsonObject = Record<string, unknown>;

type SalesforceLogRecord = {
  Id?: string;
  StartTime?: string;
  Operation?: string;
  Application?: string;
  DurationMilliseconds?: number;
  Status?: string;
  Request?: string;
  LogLength?: number;
  LogUser?: { Name?: string };
};

type OrgConnection = {
  connection: Connection;
  username: string;
  instanceUrl?: string;
  orgId?: string;
};

type ConnectionContext = OrgConnection & {
  alias?: string;
};

function stripTrailingSlash(value: string): string {
  return String(value || '').replace(/\/+$/, '');
}

function safeTargetOrg(value: string | undefined): string {
  const safe = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.@-]+/g, '_');
  return safe || 'default';
}

function resolveApexlogsRoot(workspaceRoot?: string): string {
  const root = String(workspaceRoot || '').trim();
  return root ? path.join(root, 'apexlogs') : path.join(os.tmpdir(), 'apexlogs');
}

function syncStatePath(workspaceRoot?: string): string {
  return path.join(resolveApexlogsRoot(workspaceRoot), '.alv', 'sync-state.json');
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function parseApexLogIds(value: string | null | undefined): string[] {
  const ids = new Set<string>();
  for (const token of (value ?? '').split(/[\s,]+/)) {
    const id = token.trim();
    if (APEX_LOG_ID_REGEX.test(id)) {
      ids.add(id);
    }
  }
  return Array.from(ids);
}

export async function readApexLogIdsFile(filePath: string, cwd = process.cwd()): Promise<string[]> {
  const requested = asString(filePath);
  if (!requested) return [];
  const resolvedPath = path.isAbsolute(requested) ? requested : path.resolve(cwd, requested);
  return parseApexLogIds(await fs.readFile(resolvedPath, 'utf8'));
}

export async function resolveLogDeleteIds(params: {
  ids?: string;
  idsProvided?: boolean;
  idsFile?: string;
  idsFileProvided?: boolean;
  cwd?: string;
}): Promise<string[] | undefined> {
  const inlineProvided = Boolean(params.idsProvided);
  const idsFileProvided = Boolean(params.idsFileProvided);
  const inlineIds = parseApexLogIds(params.ids);
  if (inlineProvided && !params.ids) {
    throw new Error('The --ids flag requires a comma-separated ApexLog id list.');
  }
  if (inlineProvided && inlineIds.length === 0) {
    throw new Error('No valid ApexLog ids were found in --ids.');
  }
  if (!idsFileProvided) {
    return inlineIds.length > 0 ? inlineIds : undefined;
  }
  if (!params.idsFile) {
    throw new Error('The --ids-file flag requires a file path.');
  }
  const fileIds = await readApexLogIdsFile(params.idsFile, params.cwd ?? process.cwd());
  if (fileIds.length === 0) {
    throw new Error(`No valid ApexLog ids were found in --ids-file: ${params.idsFile}`);
  }
  return Array.from(new Set([...inlineIds, ...fileIds]));
}

function orgListItem(org: SourceOrg): OrgListItem {
  return {
    username: org.username,
    alias: org.alias,
    isDefaultUsername: Boolean(org.isDefaultUsername),
    isDefaultDevHubUsername: Boolean(org.isDefaultDevHubUsername),
    isScratchOrg: Boolean(org.isScratchOrg),
    instanceUrl: org.instanceUrl
  };
}

function sortedOrgList(orgs: readonly SourceOrg[]): OrgListItem[] {
  const dedup = new Map<string, OrgListItem>();
  for (const org of orgs) {
    dedup.set(org.username, orgListItem(org));
  }
  return Array.from(dedup.values()).sort((left, right) => {
    if (left.isDefaultUsername && !right.isDefaultUsername) return -1;
    if (!left.isDefaultUsername && right.isDefaultUsername) return 1;
    return (left.alias || left.username).localeCompare(right.alias || right.username);
  });
}

type OrgConnections = {
  use<T>(
    targetOrg: string | undefined,
    signal: AbortSignal | undefined,
    run: (ctx: ConnectionContext) => Promise<T>
  ): Promise<T>;
  /** The cached connection of a resolved username. `fresh` follows a rejected session: it renews the token in place. */
  connect(username: string, options: { fresh?: boolean; signal?: AbortSignal }): Promise<ConnectionContext>;
  clear(): void;
};

/** The highest API version the org serves. `/services/data` answers without a session. */
async function orgMaxApiVersion(instanceUrl: string): Promise<string | undefined> {
  const listing = new Connection({ instanceUrl, version: DEFAULT_API_VERSION });
  const versions = await listing.request<unknown>(`${stripTrailingSlash(instanceUrl)}/services/data`);
  if (!Array.isArray(versions)) return undefined;
  let best: { value: string; numeric: number } | undefined;
  for (const entry of versions) {
    const value = asString((entry as { version?: unknown } | undefined)?.version);
    const numeric = Number(value);
    if (value && Number.isFinite(numeric) && (!best || numeric > best.numeric)) best = { value, numeric };
  }
  return best?.value;
}

function createOrgConnections(sessions: OrgSessions): OrgConnections {
  const byUsername = new Map<string, Promise<OrgConnection>>();
  const versionByInstance = new Map<string, Promise<string>>();
  const versionOf = (instanceUrl: string): Promise<string> => {
    const existing = versionByInstance.get(instanceUrl);
    if (existing) return existing;
    const pending = orgMaxApiVersion(instanceUrl).then(
      version => version ?? DEFAULT_API_VERSION,
      () => {
        versionByInstance.delete(instanceUrl);
        return DEFAULT_API_VERSION;
      }
    );
    versionByInstance.set(instanceUrl, pending);
    return pending;
  };
  const connectOrg = async (org: SourceOrg): Promise<OrgConnection> => {
    const [session, listedVersion] = await Promise.all([
      sessions.current(org),
      org.instanceUrl ? versionOf(org.instanceUrl) : undefined
    ]);
    const version =
      session.instanceUrl === org.instanceUrl && listedVersion ? listedVersion : await versionOf(session.instanceUrl);
    return {
      connection: createSessionConnection({
        username: org.username,
        session,
        version,
        renew: rejected => sessions.renew(org, rejected)
      }),
      username: org.username,
      instanceUrl: session.instanceUrl,
      orgId: session.orgId ?? org.orgId
    };
  };
  const evict = (username: string, pending: Promise<OrgConnection>): void => {
    if (byUsername.get(username) === pending) byUsername.delete(username);
  };
  const cachedConnection = (org: SourceOrg): Promise<OrgConnection> => {
    const existing = byUsername.get(org.username);
    if (existing) return existing;
    const pending = connectOrg(org);
    byUsername.set(org.username, pending);
    pending.catch(() => evict(org.username, pending));
    return pending;
  };
  return {
    async use(targetOrg, signal, run) {
      throwIfAborted(signal);
      const { org } = await sessions.resolve(targetOrg, signal);
      const cached = cachedConnection(org);
      const ctx = { ...(await awaitWithAbort(cached, signal)), alias: org.alias };
      try {
        return await run(ctx);
      } catch (error) {
        const failure = renewalFailureOf(ctx.connection, error);
        // A connection whose renewal failed refuses to renew again, so a later login would never reach it.
        if (failure !== error || (failure instanceof AlvError && failure.code === 'AUTH_REQUIRED')) {
          evict(org.username, cached);
        }
        throw failure;
      }
    },
    async connect(username, { fresh, signal }) {
      throwIfAborted(signal);
      const { org } = await sessions.resolve(username, signal);
      const ctx = await awaitWithAbort(cachedConnection(org), signal);
      // `fresh` follows a rejected handshake. A streaming client sends the connection's token as is, so
      // renew it. When renewing fails, the next handshake is rejected again and capture asks the user to log in.
      if (fresh) {
        try {
          const next = await awaitWithAbort(sessions.renew(org, String(ctx.connection.accessToken ?? '')), signal);
          ctx.connection.accessToken = next.accessToken;
          ctx.connection.instanceUrl = next.instanceUrl;
        } catch {
          throwIfAborted(signal);
        }
      }
      return { ...ctx, alias: org.alias };
    },
    clear: () => byUsername.clear()
  };
}

async function getOrgAuthFromSessions(
  sessions: OrgSessions,
  params: OrgAuthParams,
  signal?: AbortSignal
): Promise<OrgAuth> {
  const { org } = await sessions.resolve(params.username, signal);
  const rejected = asString(params.rejected);
  const session = rejected ? await sessions.renew(org, rejected, signal) : await sessions.current(org, signal);
  return { accessToken: session.accessToken, instanceUrl: session.instanceUrl, username: org.username };
}

async function resolveOrgNative(
  sessions: OrgSessions,
  params: OrgResolveParams,
  signal?: AbortSignal
): Promise<OrgResolveResult> {
  const resolved = await sessions.resolve(params.targetOrg, signal);
  return {
    requested: resolved.requested,
    username: resolved.org.username,
    alias: resolved.org.alias,
    instanceUrl: resolved.org.instanceUrl,
    source: resolved.source
  };
}

function apiVersion(connection: Connection): string {
  return connection.version || DEFAULT_API_VERSION;
}

/** Salesforce refused the session, or renewing it failed: jsforce reports the latter with this prefix. */
function isSessionRejected(error: unknown): boolean {
  return (
    (error as { errorCode?: unknown } | undefined)?.errorCode === 'INVALID_SESSION_ID' ||
    (error instanceof Error && error.message.startsWith('Unable to refresh session due to:'))
  );
}

async function connectionRequest<T = unknown>(
  connection: Connection,
  method: string,
  pathOrUrl: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  throwIfAborted(signal);
  const request: JsonObject = {
    method,
    url: pathOrUrl
  };
  if (body !== undefined) {
    request.body = typeof body === 'string' ? body : JSON.stringify(body);
    request.headers = { 'Content-Type': 'application/json' };
  }
  return (await awaitWithAbort(connection.request(request as never), signal)) as T;
}

export function resolveOrgRequestPath(ctx: Pick<ConnectionContext, 'instanceUrl'>, pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (!trimmed) {
    throw new Error('Tooling request path is required.');
  }
  if (!URL.canParse(trimmed)) {
    return trimmed.startsWith('/') ? trimmed : `/tooling/${trimmed}`;
  }
  if (!ctx.instanceUrl || !URL.canParse(ctx.instanceUrl)) {
    throw new Error('Cannot validate absolute tooling request URL because the org instance URL is unavailable.');
  }
  const requested = new URL(trimmed);
  const instance = new URL(ctx.instanceUrl);
  if (requested.origin !== instance.origin) {
    throw new Error('Absolute tooling request URLs must target the authenticated org instance.');
  }
  return `${requested.pathname}${requested.search}${requested.hash}`;
}

type StartedBetween = Pick<Parameters<ApexLogRemote['listLogs']>[0], 'startedBetween'>;

async function listLogsNative(
  ctx: ConnectionContext,
  params: LogsListParams & StartedBetween,
  signal?: AbortSignal
): Promise<RuntimeLogRow[]> {
  const limit = clampInt(params.limit, 50, 1, 200);
  const offset = clampInt(params.offset, 0, 0, 2000);
  const soql = buildApexLogListSoql({ limit, offset, cursor: params.cursor, startedBetween: params.startedBetween });
  const result = await toolingQuery<SalesforceLogRecord>(ctx.connection, soql, signal);
  return (result.records ?? []).flatMap(record =>
    record.Id
      ? [
          {
            id: record.Id,
            startTime: record.StartTime,
            operation: record.Operation,
            application: record.Application,
            durationMilliseconds: record.DurationMilliseconds,
            status: record.Status,
            request: record.Request,
            logLength: record.LogLength,
            logUser: record.LogUser ? { name: record.LogUser.Name } : undefined
          }
        ]
      : []
  );
}

export function buildApexLogListSoql(
  params: {
    limit: number;
    offset: number;
    cursor?: LogsListParams['cursor'];
  } & StartedBetween
): string {
  const baseSelect =
    'SELECT Id, StartTime, Operation, Application, DurationMilliseconds, Status, Request, LogLength, LogUser.Name FROM ApexLog';
  const { cursor, startedBetween } = params;
  const window = startedBetween
    ? `StartTime >= ${new Date(startedBetween.from).toISOString()} AND StartTime <= ${new Date(startedBetween.to).toISOString()}`
    : undefined;
  const beforeStartTime = normalizeSoqlDateTimeLiteral(cursor?.beforeStartTime);
  const beforeId = cursor?.beforeId;
  if (beforeStartTime && isSalesforceId(beforeId)) {
    const id = escapeSoqlLiteral(beforeId);
    const older = `StartTime < ${beforeStartTime} OR (StartTime = ${beforeStartTime} AND Id < '${id}')`;
    return `${baseSelect} WHERE ${window ? `${window} AND (${older})` : older} ORDER BY StartTime DESC, Id DESC LIMIT ${params.limit}`;
  }
  return `${baseSelect}${window ? ` WHERE ${window}` : ''} ORDER BY StartTime DESC, Id DESC LIMIT ${params.limit} OFFSET ${params.offset}`;
}

async function fetchLogBody(ctx: ConnectionContext, logId: string, signal?: AbortSignal): Promise<string> {
  const value = await connectionRequest<unknown>(
    ctx.connection,
    'GET',
    `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/ApexLog/${logId}/Body`,
    undefined,
    signal
  );
  return typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value);
}

export async function runLimited<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    while (index < items.length) {
      throwIfAborted(signal);
      const item = items[index++]!;
      await worker(item);
      throwIfAborted(signal);
    }
  });
  await Promise.all(workers);
}

function unreadableLogSummary(message: string): RuntimeLogTriageSummary {
  return {
    hasErrors: false,
    primaryReason: message,
    reasons: [
      {
        code: 'log_unreadable',
        severity: 'warning',
        summary: message
      }
    ]
  };
}

async function getCurrentUserId(ctx: ConnectionContext, signal?: AbortSignal): Promise<string | undefined> {
  throwIfAborted(signal);
  const username = escapeSoqlLiteral(ctx.username);
  const result = await queryData<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM User WHERE Username = '${username}' LIMIT 1`,
    { maxRecords: 1, signal }
  );
  throwIfAborted(signal);
  return asString(result.records?.[0]?.Id);
}

async function listApexLogIds(
  ctx: ConnectionContext,
  scope: 'mine' | 'all',
  limit?: number,
  signal?: AbortSignal
): Promise<string[]> {
  throwIfAborted(signal);
  const clauses: string[] = [];
  if (scope === 'mine') {
    const userId = await getCurrentUserId(ctx, signal);
    if (!userId) return [];
    clauses.push(`LogUserId = '${escapeSoqlLiteral(userId)}'`);
  }
  const limitClause = limit ? ` LIMIT ${Math.max(1, Math.floor(limit))}` : '';
  const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  const result = await toolingQuery<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM ApexLog${where} ORDER BY StartTime DESC, Id DESC${limitClause}`,
    signal
  );
  throwIfAborted(signal);
  return (result.records || []).map(record => record.Id).filter((id): id is string => isSalesforceId(id));
}

export async function deleteApexLogIds(
  ctx: ConnectionContext,
  ids: string[],
  concurrency = 3,
  signal?: AbortSignal
): Promise<{ deleted: number; failed: number; failedLogIds: string[] }> {
  throwIfAborted(signal);
  let deleted = 0;
  let failed = 0;
  const failedLogIds: string[] = [];
  let rejectedSession: unknown;
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += 200) {
    chunks.push(ids.slice(index, index + 200));
  }
  await runLimited(
    chunks,
    concurrency,
    async chunk => {
      try {
        const query = chunk.join(',');
        const result = await connectionRequest<unknown>(
          ctx.connection,
          'DELETE',
          `/services/data/v${apiVersion(ctx.connection)}/composite/sobjects?ids=${query}&allOrNone=false`,
          undefined,
          signal
        );
        throwIfAborted(signal);
        if (Array.isArray(result)) {
          for (const item of result as Array<{ id?: string; success?: boolean }>) {
            if (item.success) deleted += 1;
            else {
              failed += 1;
              if (item.id) failedLogIds.push(item.id);
            }
          }
        } else {
          deleted += chunk.length;
        }
      } catch (error) {
        if (signal?.aborted || (error instanceof AlvError && error.code === 'ABORTED')) throw abortError();
        if (isSessionRejected(error)) rejectedSession ??= error;
        failed += chunk.length;
        failedLogIds.push(...chunk);
      }
    },
    signal
  );
  throwIfAborted(signal);
  if (deleted === 0 && rejectedSession) throw rejectedSession;
  return { deleted, failed, failedLogIds };
}

async function logsDeleteNative(
  ctx: ConnectionContext,
  params: LogsDeleteParams,
  signal?: AbortSignal
): Promise<LogsDeleteResult> {
  const scope = params.scope === 'all' ? 'all' : 'mine';
  const ids = Array.isArray(params.ids)
    ? params.ids.filter(isSalesforceId)
    : await listApexLogIds(ctx, scope, params.limit, signal);
  throwIfAborted(signal);
  if (params.dryRun || !params.confirmed) {
    return {
      status: 'success',
      targetOrg: ctx.username,
      scope,
      dryRun: true,
      listed: ids.length,
      total: ids.length,
      deleted: 0,
      failed: 0,
      cancelled: 0,
      logIds: ids
    };
  }
  const summary = await deleteApexLogIds(ctx, ids, 3, signal);
  return {
    status: summary.failed > 0 ? 'partial' : 'success',
    targetOrg: ctx.username,
    scope,
    dryRun: false,
    listed: ids.length,
    total: ids.length,
    deleted: summary.deleted,
    failed: summary.failed,
    cancelled: 0,
    failedLogIds: summary.failedLogIds
  };
}

type DebugLevelDescribeField = {
  name: string;
  label: string;
  restrictedPicklist: boolean;
  picklistValues: Array<{ value: string; active: boolean }>;
};

function mapDebugLevel(record: JsonObject): RuntimeDebugLevelRecord {
  return {
    id: asString(record.Id),
    developerName: asString(record.DeveloperName) || '',
    masterLabel: asString(record.MasterLabel) || '',
    language: asString(record.Language) || '',
    workflow: asString(record.Workflow) || '',
    validation: asString(record.Validation) || '',
    callout: asString(record.Callout) || '',
    apexCode: asString(record.ApexCode) || '',
    apexProfiling: asString(record.ApexProfiling) || '',
    visualforce: asString(record.Visualforce) || '',
    system: asString(record.System) || '',
    database: asString(record.Database) || '',
    wave: asString(record.Wave) || '',
    nba: asString(record.Nba) || '',
    dataAccess: asString(record.DataAccess) || ''
  };
}

function passedDebugLevelFields(fields: Partial<DebugLevelFields>): Partial<DebugLevelFields> {
  const passed: Partial<DebugLevelFields> = {};
  for (const key of Object.keys(DEBUG_LEVEL_API_FIELDS) as Array<keyof DebugLevelFields>) {
    const value = asString(fields[key]);
    if (value) passed[key] = value;
  }
  return passed;
}

function debugLevelPayload(fields: Partial<DebugLevelFields>): JsonObject {
  const payload: JsonObject = {};
  for (const key of Object.keys(DEBUG_LEVEL_API_FIELDS) as Array<keyof DebugLevelFields>) {
    if (fields[key] !== undefined) payload[DEBUG_LEVEL_API_FIELDS[key]] = fields[key];
  }
  return payload;
}

async function assertDebugLevelPicklistValues(ctx: ConnectionContext, payload: JsonObject): Promise<void> {
  const describe = await connectionRequest<{ fields: DebugLevelDescribeField[] }>(
    ctx.connection,
    'GET',
    `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/DebugLevel/describe`
  );
  const problems = describe.fields.flatMap(field => {
    const value = asString(payload[field.name]);
    if (!value || !field.restrictedPicklist) return [];
    const allowed = field.picklistValues.filter(option => option.active).map(option => option.value);
    // DebugLevel accepted `fine` and `EN_us` on a scratch org and stored FINE and en_US, so match in any case.
    if (allowed.some(option => option.toLowerCase() === value.toLowerCase())) return [];
    return [
      `${field.label}: bad value for restricted picklist field: ${value}. Allowed values: ${allowed.join(', ')}.`
    ];
  });
  if (problems.length > 0) throw new Error(problems.join(' '));
}

async function debugLevelsListNative(ctx: ConnectionContext): Promise<RuntimeDebugLevelRecord[]> {
  const result = await toolingQuery<JsonObject>(
    ctx.connection,
    `SELECT ${DEBUG_LEVEL_FIELDS} FROM DebugLevel ORDER BY DeveloperName`
  );
  return (result.records || []).map(mapDebugLevel);
}

async function debugLevelGetNative(
  ctx: ConnectionContext,
  params: DebugLevelGetParams
): Promise<RuntimeDebugLevelRecord | undefined> {
  let where = '';
  if (params.id) where = `Id = '${escapeSoqlLiteral(params.id)}'`;
  else if (params.developerName) where = `DeveloperName = '${escapeSoqlLiteral(params.developerName)}'`;
  else throw new Error('debugLevels/get requires id or developerName.');
  const result = await toolingQuery<JsonObject>(
    ctx.connection,
    `SELECT ${DEBUG_LEVEL_FIELDS} FROM DebugLevel WHERE ${where} LIMIT 1`
  );
  return result.records?.[0] ? mapDebugLevel(result.records[0]) : undefined;
}

async function debugLevelCreateNative(
  ctx: ConnectionContext,
  params: DebugLevelCreateParams
): Promise<DebugLevelWriteResult> {
  const passed = passedDebugLevelFields(params.record);
  if (!passed.developerName) throw new Error('Debug level developer name is required.');
  const record: RuntimeDebugLevelRecord = {
    developerName: passed.developerName,
    masterLabel: passed.developerName,
    ...DEBUG_LEVEL_CREATE_DEFAULTS,
    ...passed
  };
  const payload = debugLevelPayload(record);
  if (params.dryRun || !params.confirmed) {
    await assertDebugLevelPicklistValues(ctx, payload);
    return { status: 'success', dryRun: true, record };
  }
  const result = await connectionRequest<{ id?: string }>(
    ctx.connection,
    'POST',
    `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/DebugLevel`,
    payload
  );
  const id = asString(result.id);
  return { status: 'success', id, dryRun: false, record: { id, ...record } };
}

async function debugLevelUpdateNative(
  ctx: ConnectionContext,
  params: DebugLevelUpdateParams
): Promise<DebugLevelWriteResult> {
  const { id } = params;
  const changes = passedDebugLevelFields(params.changes);
  const payload = debugLevelPayload(changes);
  if (Object.keys(payload).length === 0) throw new Error('Debug level update has no fields to change.');
  const current = await debugLevelGetNative(ctx, { id });
  if (!current) throw new Error(`Debug level ${id} was not found.`);
  const record = { ...current, ...changes, id };
  if (params.dryRun || !params.confirmed) {
    await assertDebugLevelPicklistValues(ctx, payload);
    return { status: 'success', id, dryRun: true, record };
  }
  await connectionRequest(
    ctx.connection,
    'PATCH',
    `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/DebugLevel/${id}`,
    payload
  );
  return { status: 'success', id, dryRun: false, record };
}

async function debugLevelDeleteNative(
  ctx: ConnectionContext,
  params: DebugLevelDeleteParams
): Promise<DebugLevelWriteResult> {
  if (params.dryRun || !params.confirmed) return { status: 'success', id: params.id, dryRun: true };
  await connectionRequest(
    ctx.connection,
    'DELETE',
    `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/DebugLevel/${params.id}`
  );
  return { status: 'success', id: params.id, dryRun: false };
}

async function usersSearchNative(ctx: ConnectionContext, params: UserSearchParams): Promise<UserSearchResult> {
  const limit = clampInt(params.limit, 50, 1, 200);
  const query = asString(params.query);
  const clauses = ['IsActive = true'];
  if (query) {
    const escaped = escapeSoqlLikeLiteral(query);
    clauses.push(`(Name LIKE '%${escaped}%' OR Username LIKE '%${escaped}%')`);
  }
  const result = await queryData<JsonObject>(
    ctx.connection,
    `SELECT Id, Name, Username, IsActive FROM User WHERE ${clauses.join(' AND ')} ORDER BY Name NULLS LAST LIMIT ${limit}`,
    { maxRecords: limit }
  );
  const users: UserRecord[] = (result.records || [])
    .filter(record => isSalesforceId(record.Id))
    .map(record => ({
      id: record.Id as string,
      name: asString(record.Name) || asString(record.Username) || (record.Id as string),
      username: asString(record.Username) || '',
      active: Boolean(record.IsActive)
    }));
  return { users };
}

function targetLabel(target: TraceFlagTarget): string {
  if (target.type === 'automatedProcess') return 'Automated Process';
  if (target.type === 'platformIntegration') return 'Platform Integration';
  return 'User';
}

async function resolveTraceTargets(ctx: ConnectionContext, target: TraceFlagTarget): Promise<string[]> {
  if (target.type === 'user') return isSalesforceId(target.userId) ? [target.userId] : [];
  const userType = target.type === 'automatedProcess' ? AUTOMATED_PROCESS_USER_TYPE : PLATFORM_INTEGRATION_USER_TYPE;
  const result = await queryData<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM User WHERE UserType = '${escapeSoqlLiteral(userType)}' AND IsActive = true ORDER BY Id LIMIT 200`,
    { maxRecords: 200 }
  );
  return (result.records || []).map(record => record.Id).filter((id): id is string => isSalesforceId(id));
}

function sfDateTime(date: Date): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.` +
    `${pad(date.getUTCMilliseconds(), 3)}+0000`
  );
}

function isTraceActive(record: JsonObject): boolean {
  const start = Date.parse(asString(record.StartDate) || '');
  const expiration = Date.parse(asString(record.ExpirationDate) || '');
  const now = Date.now();
  return (!Number.isFinite(start) || start <= now) && Number.isFinite(expiration) && now <= expiration;
}

/** The first active record of each resolved target, in `resolvedIds` order. */
function activeRecordPerTarget(resolvedIds: string[], records: JsonObject[]): JsonObject[] {
  const activeByTarget = new Map<string, JsonObject>();
  for (const record of records) {
    if (!isTraceActive(record)) continue;
    const tracedEntityId = asString(record.TracedEntityId);
    if (!tracedEntityId || activeByTarget.has(tracedEntityId)) continue;
    activeByTarget.set(tracedEntityId, record);
  }
  return resolvedIds.map(id => activeByTarget.get(id)).filter((record): record is JsonObject => Boolean(record));
}

export function summarizeTraceFlagRecords(params: {
  target: TraceFlagTarget;
  logType: TraceFlagLogType;
  targetLabel: string;
  resolvedIds: string[];
  records: JsonObject[];
}): TraceFlagTargetStatus {
  const activeRecords = activeRecordPerTarget(params.resolvedIds, params.records);
  const debugLevels = new Set(
    activeRecords.map(record => asString((record.DebugLevel as JsonObject | undefined)?.DeveloperName)).filter(Boolean)
  );
  const hasFullCoverage = activeRecords.length === params.resolvedIds.length;
  const singleActiveRecord =
    activeRecords.length === 1 && params.resolvedIds.length === 1 ? activeRecords[0] : undefined;

  return {
    target: params.target,
    logType: params.logType,
    targetLabel: params.targetLabel,
    targetAvailable: true,
    isActive: activeRecords.length > 0,
    traceFlagId: singleActiveRecord ? asString(singleActiveRecord.Id) : undefined,
    traceFlagIds: activeRecords.map(record => asString(record.Id)).filter((id): id is string => Boolean(id)),
    debugLevelName: hasFullCoverage && debugLevels.size === 1 ? Array.from(debugLevels)[0] : undefined,
    debugLevelMixed:
      activeRecords.length > 0 && params.resolvedIds.length > 1 && (!hasFullCoverage || debugLevels.size > 1),
    resolvedTargetCount: params.resolvedIds.length,
    activeTargetCount: activeRecords.length,
    startDate: singleActiveRecord ? asString(singleActiveRecord.StartDate) : undefined,
    expirationDate: singleActiveRecord ? asString(singleActiveRecord.ExpirationDate) : undefined
  };
}

const OTHER_TRACE_FLAG_LOG_TYPE: Record<TraceFlagLogType, TraceFlagLogType> = {
  DEVELOPER_LOG: 'USER_DEBUG',
  USER_DEBUG: 'DEVELOPER_LOG'
};

function summarizeOtherLogTypeRecords(params: {
  logType: TraceFlagLogType;
  resolvedIds: string[];
  records: JsonObject[];
}): TraceFlagOtherLogTypeStatus {
  const activeRecords = activeRecordPerTarget(params.resolvedIds, params.records);
  let expirationDate: string | undefined;
  for (const record of activeRecords) {
    const candidate = asString(record.ExpirationDate);
    if (candidate && (!expirationDate || Date.parse(candidate) > Date.parse(expirationDate))) {
      expirationDate = candidate;
    }
  }
  return {
    logType: params.logType,
    isActive: activeRecords.length > 0,
    activeTargetCount: activeRecords.length,
    ...(expirationDate ? { expirationDate } : {})
  };
}

/** The log type is interpolated into SOQL, so every trace flag call resolves it here. */
function resolveTraceFlagLogType(value: unknown): TraceFlagLogType {
  if (value === undefined) return DEFAULT_TRACE_FLAG_LOG_TYPE;
  const logType = TRACE_FLAG_LOG_TYPES.find(candidate => candidate === value);
  if (!logType) {
    throw new AlvError(
      'INVALID_ARGUMENT',
      `Unknown trace flag log type ${JSON.stringify(value)}. Use ${TRACE_FLAG_LOG_TYPES.join(' or ')}.`
    );
  }
  return logType;
}

async function traceFlagStatusNative(
  ctx: ConnectionContext,
  params: { target: TraceFlagTarget; logType: TraceFlagLogType }
): Promise<TraceFlagTargetStatus> {
  const ids = await resolveTraceTargets(ctx, params.target);
  const label = targetLabel(params.target);
  if (ids.length === 0) {
    return {
      target: params.target,
      logType: params.logType,
      targetLabel: label,
      targetAvailable: false,
      isActive: false
    };
  }
  const idList = ids.map(id => `'${escapeSoqlLiteral(id)}'`).join(',');
  const logTypeList = TRACE_FLAG_LOG_TYPES.map(logType => `'${logType}'`).join(',');
  const result = await toolingQuery<JsonObject>(
    ctx.connection,
    `SELECT Id, TracedEntityId, LogType, StartDate, ExpirationDate, DebugLevel.DeveloperName FROM TraceFlag WHERE TracedEntityId IN (${idList}) AND LogType IN (${logTypeList}) ORDER BY CreatedDate DESC`
  );
  const records = result.records || [];
  const otherLogType = OTHER_TRACE_FLAG_LOG_TYPE[params.logType];
  return {
    ...summarizeTraceFlagRecords({
      target: params.target,
      logType: params.logType,
      targetLabel: label,
      resolvedIds: ids,
      records: records.filter(record => record.LogType === params.logType)
    }),
    otherLogType: summarizeOtherLogTypeRecords({
      logType: otherLogType,
      resolvedIds: ids,
      records: records.filter(record => record.LogType === otherLogType)
    })
  };
}

async function getDebugLevelIdByName(ctx: ConnectionContext, debugLevelName: string): Promise<string> {
  const result = await toolingQuery<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM DebugLevel WHERE DeveloperName = '${escapeSoqlLiteral(debugLevelName)}' LIMIT 1`
  );
  const id = result.records?.[0]?.Id;
  if (!id) throw new Error(`Debug level '${debugLevelName}' was not found.`);
  return id;
}

async function latestTraceFlagId(
  ctx: ConnectionContext,
  tracedEntityId: string,
  logType: TraceFlagLogType
): Promise<string | undefined> {
  const result = await toolingQuery<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM TraceFlag WHERE TracedEntityId = '${escapeSoqlLiteral(tracedEntityId)}' AND LogType = '${logType}' ORDER BY CreatedDate DESC LIMIT 1`
  );
  return asString(result.records?.[0]?.Id);
}

async function traceFlagIdsForTarget(
  ctx: ConnectionContext,
  tracedEntityId: string,
  logType: TraceFlagLogType
): Promise<string[]> {
  const result = await toolingQuery<{ Id?: string }>(
    ctx.connection,
    `SELECT Id FROM TraceFlag WHERE TracedEntityId = '${escapeSoqlLiteral(tracedEntityId)}' AND LogType = '${logType}' ORDER BY CreatedDate DESC LIMIT 200`
  );
  return (result.records || []).map(record => asString(record.Id)).filter((id): id is string => Boolean(id));
}

async function traceFlagApplyNative(
  ctx: ConnectionContext,
  params: TraceFlagApplyParams & { logType: TraceFlagLogType }
): Promise<TraceFlagApplyResult> {
  const ids = await resolveTraceTargets(ctx, params.target);
  if (ids.length === 0) {
    throw new Error(`trace flag target '${targetLabel(params.target)}' was not found`);
  }
  const debugLevelId = await getDebugLevelIdByName(ctx, params.debugLevelName);
  const startDate = sfDateTime(new Date(Date.now() - 60_000));
  const expirationDate = sfDateTime(new Date(Date.now() + clampInt(params.ttlMinutes, 30, 1, 1440) * 60_000));
  if (params.dryRun || !params.confirmed) {
    return {
      status: 'success',
      logType: params.logType,
      dryRun: true,
      created: false,
      createdCount: 0,
      updatedCount: 0,
      resolvedTargetCount: ids.length,
      traceFlagIds: []
    };
  }
  const traceFlagIds: string[] = [];
  let createdCount = 0;
  let updatedCount = 0;
  for (const tracedEntityId of ids) {
    const existingId = await latestTraceFlagId(ctx, tracedEntityId, params.logType);
    if (existingId) {
      // LogType is create-only on TraceFlag, so the update never sends it.
      await connectionRequest(
        ctx.connection,
        'PATCH',
        `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/TraceFlag/${existingId}`,
        {
          DebugLevelId: debugLevelId,
          StartDate: startDate,
          ExpirationDate: expirationDate
        }
      );
      updatedCount += 1;
      traceFlagIds.push(existingId);
      continue;
    }
    const payload = {
      TracedEntityId: tracedEntityId,
      LogType: params.logType,
      DebugLevelId: debugLevelId,
      StartDate: startDate,
      ExpirationDate: expirationDate
    };
    const result = await connectionRequest<{ id?: string }>(
      ctx.connection,
      'POST',
      `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/TraceFlag`,
      payload
    );
    const id = asString(result.id);
    if (id) traceFlagIds.push(id);
    createdCount += 1;
  }
  return {
    status: 'success',
    logType: params.logType,
    dryRun: false,
    created: createdCount > 0 && updatedCount === 0,
    createdCount,
    updatedCount,
    resolvedTargetCount: ids.length,
    traceFlagIds
  };
}

async function traceFlagRemoveNative(
  ctx: ConnectionContext,
  params: TraceFlagRemoveParams & { logType: TraceFlagLogType }
): Promise<TraceFlagRemoveResult> {
  const targetIds = await resolveTraceTargets(ctx, params.target);
  if (targetIds.length === 0) {
    throw new Error(`trace flag target '${targetLabel(params.target)}' was not found`);
  }
  const ids = (
    await Promise.all(targetIds.map(tracedEntityId => traceFlagIdsForTarget(ctx, tracedEntityId, params.logType)))
  ).flat();
  if (params.dryRun || !params.confirmed) {
    return {
      status: 'success',
      logType: params.logType,
      removedCount: 0,
      resolvedTargetCount: targetIds.length,
      traceFlagIds: ids,
      dryRun: true
    };
  }
  let removed = 0;
  for (const id of ids) {
    await connectionRequest(
      ctx.connection,
      'DELETE',
      `/services/data/v${apiVersion(ctx.connection)}/tooling/sobjects/TraceFlag/${id}`
    );
    removed += 1;
  }
  return {
    status: 'success',
    logType: params.logType,
    removedCount: removed,
    resolvedTargetCount: targetIds.length,
    traceFlagIds: ids,
    dryRun: false
  };
}

const LEGACY_LOG_FILE = /^.+_07L[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?\.log$/;

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads, never creates: a missing apexlogs/ is fine when the first sync can create it in the workspace. */
async function checkWritableApexlogs(workspaceRoot: string, apexlogsRoot: string): Promise<DoctorCheck> {
  try {
    const stat = await fs.stat(apexlogsRoot);
    if (!stat.isDirectory()) return { ok: false, message: `${apexlogsRoot} is not a directory` };
    await fs.access(apexlogsRoot, fsConstants.W_OK);
    return { ok: true, message: 'apexlogs is writable' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') return { ok: false, message: errorMessageOf(error) };
  }
  try {
    await fs.access(workspaceRoot, fsConstants.W_OK);
    return {
      ok: true,
      message: 'apexlogs does not exist yet; the workspace is writable, so the first sync creates it'
    };
  } catch (error) {
    return { ok: false, message: errorMessageOf(error) };
  }
}

/** Reports the layout on disk: org folders under apexlogs/orgs and legacy `<user>_<logId>.log` files at the root. */
async function checkCacheLayout(apexlogsRoot: string): Promise<DoctorCheck> {
  const list = async (directory: string) => {
    try {
      return await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined;
      throw error;
    }
  };
  try {
    const root = await list(apexlogsRoot);
    if (!root) return { ok: true, message: 'no apexlogs directory yet' };
    const orgs = (await list(path.join(apexlogsRoot, 'orgs')))?.filter(entry => entry.isDirectory()).length ?? 0;
    const legacy = root.filter(entry => entry.isFile() && LEGACY_LOG_FILE.test(entry.name)).length;
    return {
      ok: true,
      message: `org-first layout with ${orgs} org folder(s)${legacy ? `; ${legacy} legacy log file(s) at the apexlogs root` : ''}`
    };
  } catch (error) {
    return { ok: false, message: errorMessageOf(error) };
  }
}

async function doctorNative(params: DoctorParams, sessions: OrgSessions): Promise<CoreDoctorResult> {
  const workspaceRoot = path.resolve(asString(params.workspaceRoot) ?? process.cwd());
  const apexlogsRoot = resolveApexlogsRoot(workspaceRoot);
  const result: CoreDoctorResult = {
    status: 'ok',
    platform: process.platform,
    arch: process.arch,
    workspaceRoot,
    apexlogsRoot,
    sf: { ok: true, message: '' },
    cacheLayout: await checkCacheLayout(apexlogsRoot),
    writableApexlogs: await checkWritableApexlogs(workspaceRoot, apexlogsRoot)
  };
  if (!result.writableApexlogs.ok || !result.cacheLayout.ok) result.status = 'error';
  try {
    const orgs = await sessions.orgs({ fresh: true });
    result.sf =
      orgs.length > 0
        ? { ok: true, message: `the Salesforce CLI lists ${orgs.length} org(s)` }
        : { ok: false, message: 'the Salesforce CLI lists no org; run sf org login web' };
  } catch (error) {
    result.sf = { ok: false, message: `the Salesforce CLI could not list orgs: ${errorMessageOf(error)}` };
  }
  if (!result.sf.ok && result.status === 'ok') result.status = 'warning';
  try {
    const auth = await getOrgAuthFromSessions(sessions, { username: params.targetOrg });
    result.orgAuth = { ok: true, message: `authenticated as ${auth.username || '(unknown)'}` };
  } catch (error) {
    result.status = result.status === 'error' ? 'error' : 'warning';
    result.orgAuth = { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  return result;
}

async function normalizeCurrentUserTarget(ctx: ConnectionContext, target: TraceFlagTarget): Promise<TraceFlagTarget> {
  if (target.type !== 'user' || target.userId !== 'current') return target;
  const userId = await getCurrentUserId(ctx);
  if (!userId) throw new Error('Unable to determine current user id.');
  return { type: 'user', userId };
}

async function instrumentedCall<T>(
  instrumentation: CoreInstrumentation | undefined,
  method: string,
  options: CoreCallOptions | undefined,
  run: (signal?: AbortSignal) => Promise<T>
): Promise<T> {
  const startedAt = Date.now();
  try {
    throwIfAborted(options?.signal);
    const result = await run(options?.signal);
    throwIfAborted(options?.signal);
    instrumentation?.onCall?.({ method, outcome: 'ok', durationMs: Date.now() - startedAt });
    return result;
  } catch (thrown) {
    const error = unwrapSalesforceProxyError(thrown);
    const cancelled = options?.signal?.aborted || (error instanceof AlvError && error.code === 'ABORTED');
    instrumentation?.onCall?.({
      method,
      outcome: cancelled ? 'cancelled' : 'error',
      durationMs: Date.now() - startedAt,
      error
    });
    if (cancelled && !(error instanceof AlvError)) throw abortError();
    throw error;
  }
}

export type ApexLogViewerCore = ReturnType<typeof createApexLogViewerCore>;

function createRuntimeApexLogRemote(sessions: OrgSessions, connections: OrgConnections): ApexLogRemote {
  return {
    async resolveOrg(targetOrg, signal) {
      const { org } = await sessions.resolve(targetOrg, signal);
      return { username: org.username, alias: org.alias, instanceUrl: org.instanceUrl };
    },
    async listLogs(request, signal) {
      const rows = await connections.use(request.org.username, signal, ctx =>
        listLogsNative(
          ctx,
          { limit: request.limit, cursor: request.cursor, startedBetween: request.startedBetween, offset: 0 },
          signal
        )
      );
      return rows.map(row => ({
        logId: row.id,
        startTime: row.startTime,
        operation: row.operation,
        application: row.application,
        status: row.status,
        logLength: row.logLength
      }));
    },
    readBody(request, signal) {
      return connections.use(request.org.username, signal, ctx => fetchLogBody(ctx, request.logId, signal));
    }
  };
}

export function createApexLogViewerCore(options: {
  /** The single owner of Salesforce auth. Core holds its sessions in memory and never writes auth files. */
  auth: OrgAuthSource;
  instrumentation?: CoreInstrumentation;
  apexLogRemote?: ApexLogRemote;
  surface?: CustomLogEnv['surface'];
}) {
  const call = <T>(
    method: string,
    callOptions: CoreCallOptions | undefined,
    run: (signal?: AbortSignal) => Promise<T>
  ) => instrumentedCall(options.instrumentation, method, callOptions, run);
  const sessions = createOrgSessions(options.auth);
  const connections = createOrgConnections(sessions);
  const orgCall = <T>(
    method: string,
    targetOrg: string | undefined,
    callOptions: CoreCallOptions | undefined,
    run: (ctx: ConnectionContext, signal?: AbortSignal) => Promise<T>
  ) => call(method, callOptions, signal => connections.use(targetOrg, signal, ctx => run(ctx, signal)));
  const customLogs = createCustomLogApi({
    hooks: {
      onCapture: event => options.instrumentation?.onCapture?.(event),
      onCallbackError: error =>
        options.instrumentation?.onCall?.({
          method: 'customLog.capture.callback',
          outcome: 'error',
          durationMs: 0,
          error
        })
    }
  });
  const customLogEnv = async (
    targetOrg: string | undefined,
    signal: AbortSignal | undefined
  ): Promise<CustomLogEnv> => {
    const username = await sessions.resolve(targetOrg, signal).then(
      resolved => resolved.org.username,
      async (error: unknown) => {
        const requested = asString(targetOrg);
        // A name the CLI lists no auth for still keys the events stored for it, which list, get and entry read offline.
        if (!requested || resolveTargetOrg(await sessions.orgs({ signal }), requested)) throw error;
        return requested;
      }
    );
    return {
      username,
      surface: options.surface ?? 'cli',
      use: (use, useSignal = signal) => connections.use(username, useSignal, use),
      connection: ({ fresh, signal: connectionSignal = signal } = {}) =>
        connections.connect(username, { fresh, signal: connectionSignal })
    };
  };
  const customLogCall = <T>(
    method: string,
    targetOrg: string | undefined,
    callOptions: CoreCallOptions | undefined,
    run: (env: CustomLogEnv, signal?: AbortSignal) => Promise<T>
  ) => call(method, callOptions, async signal => run(await customLogEnv(targetOrg, signal), signal));
  const apexLogRemote = options.apexLogRemote ?? createRuntimeApexLogRemote(sessions, connections);
  const rawLogLifecycle = createApexLogLifecycle({ remote: apexLogRemote });
  const lifecycleCall = <T>(
    method: string,
    callOptions: ApexLogCallOptions | undefined,
    run: (options: ApexLogCallOptions) => Promise<T>
  ): Promise<T> => {
    const startedAt = Date.now();
    return run(callOptions ?? {}).then(
      result => {
        options.instrumentation?.onCall?.({ method, outcome: 'ok', durationMs: Date.now() - startedAt });
        return result;
      },
      error => {
        const cancelled =
          callOptions?.signal?.aborted || (error instanceof ApexLogLifecycleError && error.code === 'cancelled');
        options.instrumentation?.onCall?.({
          method,
          outcome: cancelled ? 'cancelled' : 'error',
          durationMs: Date.now() - startedAt,
          error
        });
        throw error;
      }
    );
  };
  function readLifecycle(
    request: ReadApexLogRequest & { persistence?: 'required' },
    callOptions?: ApexLogCallOptions
  ): Promise<StoredApexLogBody>;
  function readLifecycle(
    request: ReadApexLogRequest & { persistence: 'best-effort' },
    callOptions?: ApexLogCallOptions
  ): Promise<ReadApexLogResult>;
  function readLifecycle(request: ReadApexLogRequest, callOptions?: ApexLogCallOptions): Promise<ReadApexLogResult> {
    if (request.persistence === 'best-effort') {
      return lifecycleCall('log.lifecycle.read', callOptions, lifecycleOptions =>
        rawLogLifecycle.read(request as ReadApexLogRequest & { persistence: 'best-effort' }, lifecycleOptions)
      );
    }
    return lifecycleCall('log.lifecycle.read', callOptions, lifecycleOptions =>
      rawLogLifecycle.read(request as ReadApexLogRequest & { persistence?: 'required' }, lifecycleOptions)
    );
  }
  const logLifecycle: ApexLogLifecycle = {
    requireLocalPath: (request, callOptions) =>
      lifecycleCall('log.lifecycle.requireLocalPath', callOptions, lifecycleOptions =>
        rawLogLifecycle.requireLocalPath(request, lifecycleOptions)
      ),
    availableLocalPaths: (request, callOptions) =>
      lifecycleCall('log.lifecycle.availableLocalPaths', callOptions, lifecycleOptions =>
        rawLogLifecycle.availableLocalPaths(request, lifecycleOptions)
      ),
    read: readLifecycle,
    sync: (request, callOptions) =>
      lifecycleCall('log.lifecycle.sync', callOptions, lifecycleOptions =>
        rawLogLifecycle.sync(request, lifecycleOptions)
      ),
    downloadRelated: (request, callOptions) =>
      lifecycleCall('log.lifecycle.downloadRelated', callOptions, lifecycleOptions =>
        rawLogLifecycle.downloadRelated(request, lifecycleOptions)
      ),
    status: (request, callOptions) =>
      lifecycleCall('log.lifecycle.status', callOptions, lifecycleOptions =>
        rawLogLifecycle.status(request, lifecycleOptions)
      ),
    triage: (request, callOptions) =>
      lifecycleCall('log.lifecycle.triage', callOptions, lifecycleOptions =>
        rawLogLifecycle.triage(request, lifecycleOptions)
      ),
    purge: (request, callOptions) =>
      lifecycleCall('log.lifecycle.purge', callOptions, lifecycleOptions =>
        rawLogLifecycle.purge(request, lifecycleOptions)
      ),
    dispose: () => rawLogLifecycle.dispose()
  };

  return {
    logLifecycle,
    doctor: (params: DoctorParams = {}, callOptions?: CoreCallOptions) =>
      call('doctor', callOptions, () => doctorNative(params, sessions)),
    org: {
      /** The orgs `sf` listed, memoized for the runtime's life. `forceRefresh` asks `sf` again. */
      list: (params: OrgListParams = {}, callOptions?: CoreCallOptions) =>
        call('org.list', callOptions, async signal =>
          sortedOrgList(await sessions.orgs({ fresh: params.forceRefresh === true, signal }))
        ),
      resolve: (params: OrgResolveParams = {}, callOptions?: CoreCallOptions) =>
        call('org.resolve', callOptions, signal => resolveOrgNative(sessions, params, signal)),
      /** The session in memory, asked of the auth source at first use. `rejected` names a token Salesforce refused. */
      getAuth: (params: OrgAuthParams = {}, callOptions?: CoreCallOptions) =>
        call('org.getAuth', callOptions, signal => getOrgAuthFromSessions(sessions, params, signal))
    },
    log: {
      list: (params: LogsListParams = {}, callOptions?: CoreCallOptions) =>
        call('log.list', callOptions, async signal => {
          if (!options.apexLogRemote) {
            return connections.use(params.username, signal, ctx => listLogsNative(ctx, params, signal));
          }
          const org = await apexLogRemote.resolveOrg(params.username, signal);
          const rows = await apexLogRemote.listLogs(
            {
              org,
              limit: clampInt(params.limit, 50, 1, 200),
              cursor: params.cursor
            },
            signal
          );
          return rows.map(row => ({
            id: row.logId,
            startTime: row.startTime,
            operation: row.operation,
            application: row.application,
            status: row.status,
            logLength: row.logLength,
            logUser: row.logUser
          }));
        }),
      sync: (params: LogsSyncParams = {}, callOptions?: LogSyncCallOptions) =>
        call('log.sync', callOptions, async signal => {
          const workspaceRoot = asString(params.workspaceRoot);
          if (!workspaceRoot) throw new AlvError('INVALID_ARGUMENT', 'workspaceRoot is required.');
          const onProgress = callOptions?.onProgress;
          const result = await rawLogLifecycle.sync(
            {
              workspaceRoot,
              targetOrg: params.targetOrg,
              mode: params.forceFull ? 'full' : 'incremental',
              concurrency: params.concurrency
            },
            {
              signal,
              ...(onProgress
                ? {
                    observe: event => {
                      // Each log's own acquisition reports under its operation; only the sync's events count.
                      if (event.operation !== 'sync') return;
                      if (event.phase === 'listing-remote') {
                        onProgress({ phase: 'listing', completed: event.completed ?? 0 });
                      } else if (event.phase === 'materializing') {
                        onProgress({ phase: 'saving', completed: event.completed ?? 0, total: event.total });
                      }
                    }
                  }
                : {})
            }
          );
          return {
            status: result.status,
            targetOrg: result.resolvedUsername,
            safeTargetOrg: safeTargetOrg(result.resolvedUsername),
            apexlogsRoot: resolveApexlogsRoot(workspaceRoot),
            orgLogsRoot: path.join(
              resolveApexlogsRoot(workspaceRoot),
              'orgs',
              safeTargetOrg(result.resolvedUsername),
              'logs'
            ),
            downloaded: result.downloaded,
            cached: result.existing + result.materialized,
            failed: result.failures.length,
            failures: result.failures.map(failure => ({ logId: failure.logId, code: failure.error.code })),
            checkpointAdvanced: result.checkpoint.advanced,
            stateFile: syncStatePath(workspaceRoot),
            lastSyncedLogId: result.checkpoint.lastLogId
          };
        }),
      status: (params: LogsStatusParams = {}, callOptions?: CoreCallOptions) =>
        call('log.status', callOptions, async signal => {
          const workspaceRoot = asString(params.workspaceRoot) ?? process.cwd();
          // Without a target, the org `log sync` would use; without a default org, the local status alone.
          const requested =
            asString(params.targetOrg) ??
            (await sessions.resolve(undefined, signal).then(
              resolved => resolved.org.username,
              () => undefined
            ));
          const result = await rawLogLifecycle.status({ workspaceRoot, targetOrg: requested }, { signal });
          const targetOrg = result.resolvedUsername ?? asString(requested) ?? 'default';
          return {
            targetOrg,
            safeTargetOrg: safeTargetOrg(targetOrg),
            workspaceRoot,
            apexlogsRoot: resolveApexlogsRoot(workspaceRoot),
            ...(result.resolvedUsername
              ? {
                  orgLogsRoot: path.join(
                    resolveApexlogsRoot(workspaceRoot),
                    'orgs',
                    safeTargetOrg(result.resolvedUsername),
                    'logs'
                  )
                }
              : {}),
            stateFile: syncStatePath(workspaceRoot),
            logCount: result.localLogCount,
            hasState: result.hasState,
            lastSyncStartedAt: result.lastSyncStartedAt,
            lastSyncCompletedAt: result.lastSyncCompletedAt,
            lastSyncedLogId: result.lastSyncedLogId,
            lastSyncedStartTime: result.lastSyncedStartTime,
            downloadedCount: result.lastSync.downloaded,
            cachedCount: result.lastSync.existing + result.lastSync.materialized,
            failedCount: result.lastSync.failed
          };
        }),
      read: (params: LogsReadParams, callOptions?: CoreCallOptions) =>
        call('log.read', callOptions, async signal => {
          const workspaceRoot = asString(params.workspaceRoot);
          if (!workspaceRoot) throw new AlvError('INVALID_ARGUMENT', 'workspaceRoot is required.');
          const result = await rawLogLifecycle.read(
            {
              workspaceRoot,
              targetOrg: params.targetOrg,
              log: { logId: params.logId },
              maxBytes: params.maxBytes
            },
            { signal }
          );
          return {
            logId: result.logId,
            path: result.localPath,
            body: result.body,
            sizeBytes: result.sizeBytes,
            truncated: result.truncated
          };
        }),
      resolve: (params: LogsResolveParams, callOptions?: CoreCallOptions) =>
        call('log.resolve', callOptions, async signal => {
          const workspaceRoot = asString(params.workspaceRoot) ?? process.cwd();
          const result = await rawLogLifecycle.availableLocalPaths(
            {
              workspaceRoot,
              targetOrg: params.targetOrg,
              logs: [{ logId: params.logId }]
            },
            { signal }
          );
          if (result.failures[0]) throw result.failures[0].error;
          const localPath = result.available[0]?.localPath;
          return { logId: params.logId, path: localPath, cached: Boolean(localPath) };
        }),
      triage: (params: LogsTriageParams, callOptions?: CoreCallOptions) =>
        call('log.triage', callOptions, async signal => {
          const workspaceRoot = asString(params.workspaceRoot);
          if (!workspaceRoot) throw new AlvError('INVALID_ARGUMENT', 'workspaceRoot is required.');
          const result = await rawLogLifecycle.triage(
            {
              workspaceRoot,
              targetOrg: params.username,
              logs: params.logIds.map(logId => ({ logId, startTime: params.logStartTimes?.[logId] }))
            },
            { signal }
          );
          return result.entries.map(entry =>
            entry.status === 'triaged'
              ? { logId: entry.log.logId, summary: entry.summary }
              : { logId: entry.log.logId, summary: unreadableLogSummary(entry.error.message) }
          );
        }),
      delete: (params: LogsDeleteParams = {}, callOptions?: CoreCallOptions) =>
        orgCall('log.delete', params.targetOrg, callOptions, (ctx, signal) => logsDeleteNative(ctx, params, signal))
    },
    customLog: {
      sources: (params: CustomLogSourcesParams, callOptions?: CoreCallOptions) =>
        customLogCall('customLog.sources', params.targetOrg, callOptions, (env, signal) =>
          customLogs.sources(env, params, signal)
        ),
      list: (params: CustomLogListParams, callOptions?: CoreCallOptions) =>
        customLogCall('customLog.list', params.targetOrg, callOptions, (env, signal) =>
          customLogs.list(env, params, signal)
        ),
      get: (params: CustomLogGetParams, callOptions?: CoreCallOptions) =>
        customLogCall('customLog.get', params.targetOrg, callOptions, (env, signal) =>
          customLogs.get(env, params, signal)
        ),
      entry: (params: CustomLogEntryParams, callOptions?: CoreCallOptions) =>
        customLogCall('customLog.entry', params.targetOrg, callOptions, (env, signal) =>
          customLogs.entry(env, params, signal)
        ),
      // The username resolves from local files, so it ignores the signal: an aborted capture resolves with
      // outcome `aborted` from the api, at whatever step it stopped, and never rejects with ABORTED.
      capture: async (
        params: CustomLogCaptureParams,
        callOptions?: CaptureCallOptions
      ): Promise<CustomLogCaptureResult> =>
        customLogs.capture(await customLogEnv(params.targetOrg, undefined), params, callOptions)
    },
    user: {
      search: (params: UserSearchParams = {}, callOptions?: CoreCallOptions) =>
        orgCall('user.search', params.targetOrg, callOptions, ctx => usersSearchNative(ctx, params))
    },
    traceFlag: {
      status: (params: TraceFlagStatusParams, callOptions?: CoreCallOptions) =>
        orgCall('traceFlag.status', params.targetOrg, callOptions, async ctx =>
          traceFlagStatusNative(ctx, {
            logType: resolveTraceFlagLogType(params.logType),
            target: await normalizeCurrentUserTarget(ctx, params.target)
          })
        ),
      apply: (params: TraceFlagApplyParams, callOptions?: CoreCallOptions) =>
        orgCall('traceFlag.apply', params.targetOrg, callOptions, async ctx =>
          traceFlagApplyNative(ctx, {
            ...params,
            logType: resolveTraceFlagLogType(params.logType),
            target: await normalizeCurrentUserTarget(ctx, params.target)
          })
        ),
      remove: (params: TraceFlagRemoveParams, callOptions?: CoreCallOptions) =>
        orgCall('traceFlag.remove', params.targetOrg, callOptions, async ctx =>
          traceFlagRemoveNative(ctx, {
            ...params,
            logType: resolveTraceFlagLogType(params.logType),
            target: await normalizeCurrentUserTarget(ctx, params.target)
          })
        )
    },
    debugLevel: {
      list: (params: DebugLevelListParams = {}, callOptions?: CoreCallOptions) =>
        orgCall('debugLevel.list', params.targetOrg, callOptions, ctx => debugLevelsListNative(ctx)),
      get: (params: DebugLevelGetParams = {}, callOptions?: CoreCallOptions) =>
        orgCall('debugLevel.get', params.targetOrg, callOptions, ctx => debugLevelGetNative(ctx, params)),
      create: (params: DebugLevelCreateParams, callOptions?: CoreCallOptions) =>
        orgCall('debugLevel.create', params.targetOrg, callOptions, ctx => debugLevelCreateNative(ctx, params)),
      update: (params: DebugLevelUpdateParams, callOptions?: CoreCallOptions) =>
        orgCall('debugLevel.update', params.targetOrg, callOptions, ctx => debugLevelUpdateNative(ctx, params)),
      delete: (params: DebugLevelDeleteParams, callOptions?: CoreCallOptions) =>
        orgCall('debugLevel.delete', params.targetOrg, callOptions, ctx => debugLevelDeleteNative(ctx, params))
    },
    tooling: {
      query: (params: ToolingQueryParams, callOptions?: CoreCallOptions): Promise<ToolingQueryResult> =>
        orgCall('tooling.query', params.targetOrg, callOptions, ctx => toolingQuery(ctx.connection, params.soql)),
      get: (params: ToolingRequestGetParams, callOptions?: CoreCallOptions) =>
        orgCall('tooling.get', params.targetOrg, callOptions, ctx =>
          connectionRequest(ctx.connection, 'GET', resolveOrgRequestPath(ctx, params.path))
        )
    },
    /** Ends the capture runs and releases their leases before the connections and sessions are cleared. */
    dispose: async (): Promise<void> => {
      await customLogs.dispose();
      connections.clear();
      sessions.clear();
      rawLogLifecycle.dispose();
    }
  };
}
