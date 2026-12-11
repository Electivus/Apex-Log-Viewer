import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { getOrgAuth, refreshOrgAuth, assertToolingReady, primeOrgAuthCache, type OrgAuth } from './tooling';
import { runSfJson } from './sfCli';
import { textOf } from './text';
import { timeE2eStep } from './timing';
import {
  resolveDevHubConfig,
  authenticateDevHub,
  scratchSignupEnv,
  isUsableSfdxAuthUrl,
  safeSfFailureMessage,
  type DevHubSession
} from '../../../scripts/devhub-auth.js';
import { envFlag } from '../../../scripts/env-flag.js';

export type ScratchOrgStrategy = 'single' | 'pool';

export type ScratchOrgCleanupOptions = {
  success?: boolean;
  needsRecreate?: boolean;
  errorMessage?: string;
  lastRunResult?: string;
};

export type ScratchOrgResult = {
  devHubAlias: string;
  scratchAlias: string;
  created: boolean;
  strategy: ScratchOrgStrategy;
  slotKey?: string;
  leaseToken?: string;
  cleanup: (options?: ScratchOrgCleanupOptions) => Promise<void>;
  assertLeaseHealthy?: () => void;
};

type OrgDisplaySummary = {
  status?: string;
  expirationDate?: string;
  accessToken?: string;
  instanceUrl?: string;
  username?: string;
  sfdxAuthUrl?: string;
};

type HttpError = Error & {
  status?: number;
};

type PoolAcquireRequest = {
  poolKey: string;
  leaseOwner: string;
  leaseTtlSeconds: number;
  definitionHash: string;
  seedVersion: string;
  minRemainingMinutes: number;
};

type PoolAcquireResponse = {
  ok?: boolean;
  poolKey?: string;
  slotKey?: string;
  scratchAlias?: string;
  leaseToken?: string;
  leaseExpiresAt?: string;
  leaseState?: string;
  leaseOwner?: string;
  needsCreate?: boolean;
  scratchUsername?: string;
  scratchLoginUrl?: string;
  scratchAuthUrl?: string;
  scratchOrgId?: string;
  scratchOrgInfoId?: string;
  activeScratchOrgId?: string;
  scratchExpiresAt?: string;
  definitionHash?: string;
  seedVersion?: string;
  provisioningMode?: string;
  snapshotName?: string;
  scratchDurationDays?: number;
};

type PoolHeartbeatRequest = {
  poolKey: string;
  slotKey: string;
  leaseToken: string;
  leaseTtlSeconds: number;
};

type PoolFinalizeRequest = {
  poolKey: string;
  slotKey: string;
  leaseToken: string;
  definitionHash: string;
  seedVersion: string;
  created: boolean;
  lastRunResult?: string;
  scratchAuthUrl?: string;
};

type PoolReleaseRequest = {
  poolKey: string;
  slotKey: string;
  leaseToken: string;
  success: boolean;
  needsRecreate?: boolean;
  lastRunResult?: string;
  errorMessage?: string;
  scratchAuthUrl?: string;
};

type PoolConfigSummary = {
  snapshotName?: string;
  definitionHash?: string;
  seedVersion?: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function readEnvValue(name: string): string | undefined {
  const value = String(process.env[name] || '').trim();
  return value || undefined;
}

function isUsableSecret(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const text = value.trim();
  if (!text) {
    return false;
  }
  if (/^\[?redacted\]?/i.test(text)) {
    return false;
  }
  return !/use ['"]?sf org auth/i.test(text);
}

function readSfResult(payload: unknown): Record<string, unknown> {
  const result = (payload as { result?: unknown } | undefined)?.result ?? payload;
  return result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
}

function mapOrgDisplay(result: any): OrgDisplaySummary {
  const org = result?.result ?? {};
  return {
    status: typeof org.status === 'string' ? org.status.trim() : undefined,
    expirationDate: typeof org.expirationDate === 'string' ? org.expirationDate.trim() : undefined,
    accessToken: isUsableSecret(org.accessToken) ? org.accessToken : undefined,
    instanceUrl:
      typeof org.instanceUrl === 'string'
        ? org.instanceUrl
        : typeof org.instance_url === 'string'
          ? org.instance_url
          : typeof org.loginUrl === 'string'
            ? org.loginUrl
            : undefined,
    username: typeof org.username === 'string' ? org.username : undefined,
    sfdxAuthUrl: isUsableSecret(org.sfdxAuthUrl) ? org.sfdxAuthUrl : undefined
  };
}

function isReusableScratchOrg(display: OrgDisplaySummary | undefined, nowMs = Date.now()): boolean {
  if (!display) {
    return false;
  }

  const normalizedStatus = String(display.status || '')
    .trim()
    .toLowerCase();
  if (normalizedStatus === 'deleted' || normalizedStatus === 'expired') {
    return false;
  }

  if (display.expirationDate) {
    const expiresAt = Date.parse(display.expirationDate);
    if (Number.isFinite(expiresAt) && expiresAt < nowMs) {
      return false;
    }
  }

  return true;
}

function shouldKeepScratchOrg(): boolean {
  if (process.env.SF_TEST_KEEP_ORG !== undefined) {
    return envFlag('SF_TEST_KEEP_ORG');
  }
  return !envFlag('CI');
}

function resolveScratchStrategy(): ScratchOrgStrategy {
  const configured = String(process.env.SF_SCRATCH_STRATEGY || '')
    .trim()
    .toLowerCase();
  if (!configured) {
    return readEnvValue('SF_SCRATCH_POOL_NAME') ? 'pool' : 'single';
  }
  if (configured === 'single' || configured === 'pool') {
    return configured;
  }
  throw new Error(`Invalid SF_SCRATCH_STRATEGY value '${configured}'. Expected 'single' or 'pool'.`);
}

async function getOrgDisplayOrThrow(alias: string, options?: { verbose?: boolean }): Promise<OrgDisplaySummary> {
  const args = ['org', 'display', '--target-org', alias];
  if (options?.verbose) {
    args.push('--verbose');
  }
  return mapOrgDisplay(await runSfJson(args));
}

async function getOrgDisplay(alias: string, options?: { verbose?: boolean }): Promise<OrgDisplaySummary | undefined> {
  try {
    return await getOrgDisplayOrThrow(alias, options);
  } catch (error) {
    console.warn(`[e2e] sf org display failed for alias '${alias}': ${safeSfFailureMessage(error)}`);
    return undefined;
  }
}

async function resolveOrgAuthForReady(
  alias: string,
  options?: { forceRefresh?: boolean }
): Promise<OrgAuth | undefined> {
  try {
    const auth = await getOrgAuth(alias, options);
    primeOrgAuthCache(alias, auth);
    return auth;
  } catch (error) {
    console.warn(`[e2e] sf org auth failed for alias '${alias}': ${safeSfFailureMessage(error)}`);
    return undefined;
  }
}

async function clearStaleScratchOrg(alias: string): Promise<void> {
  try {
    await runSfJson(['org', 'logout', '--target-org', alias, '--no-prompt']);
  } catch (error) {
    console.warn(
      `[e2e] sf org logout failed for stale alias '${alias}': ${error instanceof Error ? error.message : String(error)}`
    );
  }

  try {
    await runSfJson(['alias', 'unset', alias]);
  } catch (error) {
    console.warn(
      `[e2e] sf alias unset failed for stale alias '${alias}': ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function waitForScratchOrgReady(targetOrg: string, auth?: OrgAuth): Promise<void> {
  const timeoutMs = Math.max(30_000, Number(process.env.SF_SCRATCH_READY_TIMEOUT_MS || 240_000) || 240_000);
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      if (auth) {
        await assertToolingReady(auth, { timeoutMs: 30_000 });
      } else {
        await runSfJson(
          [
            'data',
            'query',
            '--query',
            'SELECT Id FROM DebugLevel LIMIT 1',
            '--use-tooling-api',
            '--target-org',
            targetOrg
          ],
          { timeoutMs: 30_000 }
        );
      }
      return;
    } catch (error) {
      lastError = error;
      await sleep(auth ? 1_000 : 5_000);
    }
  }

  const detail = safeSfFailureMessage(lastError);
  throw new Error(`Scratch org '${targetOrg}' was not ready after ${timeoutMs}ms. ${detail}`.trim());
}

type ScratchProjectContext = {
  cwd: string;
  defFile: string;
  cleanup: (shouldDeleteScratch: boolean, scratchAlias: string) => Promise<void>;
};

async function createScratchProjectContext(
  definition: Record<string, unknown>,
  deleteScratch?: (alias: string) => Promise<void>
): Promise<ScratchProjectContext> {
  const tmp = await mkdtemp(path.join(tmpdir(), 'alv-scratch-'));
  const defFile = path.join(tmp, 'project-scratch-def.json');
  const projectFile = path.join(tmp, 'sfdx-project.json');

  await writeFile(defFile, JSON.stringify(definition, null, 2), 'utf8');
  await mkdir(path.join(tmp, 'force-app'), { recursive: true });
  await writeFile(
    projectFile,
    JSON.stringify(
      {
        packageDirectories: [{ path: 'force-app', default: true }],
        name: 'apex-log-viewer-e2e',
        namespace: '',
        sfdcLoginUrl: 'https://login.salesforce.com',
        sourceApiVersion: '65.0'
      },
      null,
      2
    ),
    'utf8'
  );

  return {
    cwd: tmp,
    defFile,
    cleanup: async (shouldDeleteScratch: boolean, scratchAlias: string) => {
      try {
        if (shouldDeleteScratch) {
          try {
            if (deleteScratch) await deleteScratch(scratchAlias);
            else await runSfJson(['org', 'delete', 'scratch', '-o', scratchAlias, '--no-prompt'], { cwd: tmp });
          } catch (error) {
            if (deleteScratch) throw error;
            // Best-effort cleanup.
          }
        }
      } finally {
        try {
          await rm(tmp, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup.
        }
      }
    }
  };
}

function stableJsonForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(entry => stableJsonForHash(entry));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
  const normalized: Record<string, unknown> = {};
  for (const [key, entryValue] of entries) {
    normalized[key] = stableJsonForHash(entryValue);
  }
  return normalized;
}

function createDefinitionHash(definition: Record<string, unknown>): string {
  const normalized = stableJsonForHash(definition);
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function buildBaseScratchDefinition(options?: { snapshotName?: string }): Record<string, unknown> {
  if (options?.snapshotName) {
    return {
      orgName: 'apex-log-viewer-e2e',
      snapshot: options.snapshotName
    };
  }
  return {
    orgName: 'apex-log-viewer-e2e',
    edition: 'Developer',
    hasSampleData: false
  };
}

function buildPoolScratchDefinition(options: {
  poolKey: string;
  slotKey: string;
  definitionHash: string;
  seedVersion: string;
  snapshotName?: string;
  definition?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    ...(options.definition ?? buildBaseScratchDefinition({ snapshotName: options.snapshotName })),
    alvPoolKey__c: options.poolKey,
    alvSlotKey__c: options.slotKey,
    alvDefinitionHash__c: options.definitionHash,
    alvSeedVersion__c: options.seedVersion
  };
}

function resolvePoolSeedVersion(): string {
  return String(process.env.SF_SCRATCH_POOL_SEED_VERSION || '').trim();
}

function resolvePoolKey(): string {
  const poolKey = readEnvValue('SF_SCRATCH_POOL_NAME');
  if (!poolKey) {
    throw new Error('Missing required scratch-org pool configuration. Set SF_SCRATCH_POOL_NAME.');
  }
  return poolKey;
}

function resolvePoolLeaseOwner(): string {
  const configured = readEnvValue('SF_SCRATCH_POOL_OWNER');
  if (configured) {
    return configured;
  }
  if (process.env.GITHUB_RUN_ID) {
    return `github:${process.env.GITHUB_RUN_ID}/${process.env.GITHUB_RUN_ATTEMPT || '1'}`;
  }
  return `local:${hostname()}:${process.pid}`;
}

function resolvePoolLeaseTtlSeconds(): number {
  return Math.max(60, Number(process.env.SF_SCRATCH_POOL_LEASE_TTL_SECONDS || 5400) || 5400);
}

function resolvePoolAcquireTimeoutSeconds(): number {
  return Math.max(30, Number(process.env.SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS || 600) || 600);
}

function resolvePoolHeartbeatSeconds(leaseTtlSeconds: number): number {
  const defaultHeartbeatSeconds = Math.max(30, Math.min(60, Math.floor(leaseTtlSeconds / 2)));
  if (process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS !== undefined) {
    const rawValue = String(process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS || '').trim();
    if (!rawValue) {
      return defaultHeartbeatSeconds;
    }
    const configured = Number(rawValue);
    if (!Number.isFinite(configured) || configured <= 0) {
      return 0;
    }
    return Math.max(15, Math.floor(configured));
  }
  return defaultHeartbeatSeconds;
}

function resolvePoolMinRemainingMinutes(): number {
  return Math.max(0, Number(process.env.SF_SCRATCH_POOL_MIN_REMAINING_MINUTES || 120) || 120);
}

function resolvePoolSnapshotName(): string | undefined {
  return readEnvValue('SF_SCRATCH_POOL_SNAPSHOT_NAME');
}

function isHttpError(error: unknown, status: number): boolean {
  return Number((error as HttpError | undefined)?.status) === status;
}

async function requestOrgJson(
  auth: OrgAuth,
  method: string,
  resourcePath: string,
  body?: unknown,
  allowRefresh = true
): Promise<any> {
  const url = `${auth.instanceUrl.replace(/\/+$/, '')}${resourcePath}`;
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).catch(error => {
    throw new Error(safeSfFailureMessage(error, 'Salesforce pool transport failed.'));
  });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 && allowRefresh && (await refreshOrgAuth(auth))) {
      return requestOrgJson(auth, method, resourcePath, body, false);
    }
    const safeDetail = formatHttpErrorDetail(text);
    const error = new Error(
      `HTTP ${response.status} for ${resourcePath}${safeDetail ? ` -> ${safeDetail}` : ''}`
    ) as HttpError;
    error.status = response.status;
    throw error;
  }
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function escapeSoqlLiteral(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

async function queryOrgRecords(auth: OrgAuth, soql: string, requireComplete = false): Promise<any[]> {
  const response = await requestOrgJson(
    auth,
    'GET',
    `/services/data/v${auth.apiVersion}/query/?q=${encodeURIComponent(soql)}`
  );
  if (requireComplete && (response?.done !== true || !Array.isArray(response.records))) {
    throw new Error('Cannot confirm scratch metadata: incomplete Salesforce query response.');
  }
  return Array.isArray(response?.records) ? response.records : [];
}

function formatHttpErrorDetail(text: string): string | undefined {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed);
    const messages = collectSafeErrorMessages(parsed);
    if (messages.length > 0) {
      return messages.join(' | ');
    }
  } catch {
    // Fall through to a generic redacted marker.
  }

  return 'response body redacted';
}

function collectSafeErrorMessages(value: unknown): string[] {
  const messages = new Set<string>();
  const queue: unknown[] = [value];

  while (queue.length > 0 && messages.size < 3) {
    const current = queue.shift();
    if (!current || typeof current !== 'object') {
      continue;
    }

    if (Array.isArray(current)) {
      queue.push(...current);
      continue;
    }

    const record = current as Record<string, unknown>;
    // Remote exception messages can embed DML values, including the stored
    // scratch credential. Classify known failures without echoing that text.
    const detail = `${textOf(record.errorCode)} ${textOf(record.message)}`;
    const diagnostics: Array<[RegExp, string]> = [
      [
        /INSUFFICIENT_ACCESS/,
        "INSUFFICIENT_ACCESS: Check the configured identity's grants. For a scratch owned by another user, have its existing owner or administrator drain and delete it before transitioning the slot."
      ],
      [/INVALID_SESSION_ID/, 'INVALID_SESSION_ID: Dev Hub authentication could not be renewed.'],
      [/no longer leased by this caller/, 'The slot is no longer leased by this caller.'],
      [
        /No scratch-org pool slot.*available|No scratch-org pool slots are configured/,
        'No scratch-org pool slot is available.'
      ],
      [/pool .* is disabled/, 'The configured scratch-org pool is disabled.'],
      [/was not found|No ScratchOrgInfo was found/, 'The requested pool, slot or scratch record was not found.'],
      [/Missing required field/, 'The pool request is missing a required field.']
    ];
    for (const [pattern, diagnostic] of diagnostics) {
      if (pattern.test(detail)) messages.add(diagnostic);
    }

    if (Array.isArray(record.errors)) {
      queue.push(...record.errors);
    }
  }

  return Array.from(messages);
}

async function acquirePoolLeaseWithRetry(auth: OrgAuth, request: PoolAcquireRequest): Promise<PoolAcquireResponse> {
  const timeoutMs = resolvePoolAcquireTimeoutSeconds() * 1000;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      return (await requestOrgJson(
        auth,
        'POST',
        '/services/apexrest/alv/scratch-pool/v1/acquire',
        request
      )) as PoolAcquireResponse;
    } catch (error) {
      lastError = error;
      if (!isHttpError(error, 409)) {
        throw error;
      }
      await sleep(5_000);
    }
  }

  const detail = lastError instanceof Error ? lastError.message : textOf(lastError);
  throw new Error(`Timed out waiting for a scratch-org pool lease after ${timeoutMs}ms. ${detail}`.trim());
}

async function heartbeatPoolLease(auth: OrgAuth, request: PoolHeartbeatRequest): Promise<void> {
  await requestOrgJson(auth, 'POST', '/services/apexrest/alv/scratch-pool/v1/heartbeat', request);
}

async function finalizePoolLease(auth: OrgAuth, request: PoolFinalizeRequest): Promise<PoolAcquireResponse> {
  return (await requestOrgJson(
    auth,
    'POST',
    '/services/apexrest/alv/scratch-pool/v1/finalize',
    request
  )) as PoolAcquireResponse;
}

async function releasePoolLease(auth: OrgAuth, request: PoolReleaseRequest): Promise<void> {
  await requestOrgJson(auth, 'POST', '/services/apexrest/alv/scratch-pool/v1/release', request);
}

async function tryReleaseIncompletePoolLease(
  auth: OrgAuth,
  poolKey: string,
  lease: Partial<PoolAcquireResponse>,
  errorMessage: string
): Promise<void> {
  const slotKey = String(lease.slotKey || '').trim();
  const leaseToken = String(lease.leaseToken || '').trim();
  if (!slotKey || !leaseToken) {
    return;
  }

  try {
    await releasePoolLease(auth, {
      poolKey,
      slotKey,
      leaseToken,
      success: false,
      needsRecreate: true,
      lastRunResult: 'failed',
      errorMessage
    });
  } catch (error) {
    console.warn(
      `[e2e] scratch-org pool release failed after an incomplete acquire response for slot '${slotKey}': ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

class ScratchDeleteDeniedError extends Error {}

class SlotRecreateRefusedError extends Error {}

async function deleteExistingPooledScratch(
  auth: OrgAuth,
  lease: Pick<PoolAcquireResponse, 'poolKey' | 'slotKey' | 'activeScratchOrgId' | 'scratchOrgInfoId'>
): Promise<void> {
  const triedIds = new Set<string>();

  const deleteRecord = async (sobject: 'ActiveScratchOrg' | 'ScratchOrgInfo', id: string): Promise<boolean> => {
    try {
      await requestOrgJson(auth, 'DELETE', `/services/data/v${auth.apiVersion}/sobjects/${sobject}/${id}`);
      return true;
    } catch (error) {
      if (isHttpError(error, 404)) {
        return false;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw message.includes('INSUFFICIENT_ACCESS') ? new ScratchDeleteDeniedError(message) : error;
    }
  };

  const tryDeleteByIds = async (ids: { activeScratchOrgId?: string; scratchOrgInfoId?: string }): Promise<void> => {
    if (ids.scratchOrgInfoId) {
      triedIds.add(ids.scratchOrgInfoId);
      let info;
      try {
        info = await requestOrgJson(
          auth,
          'GET',
          `/services/data/v${auth.apiVersion}/sobjects/ScratchOrgInfo/${encodeURIComponent(ids.scratchOrgInfoId)}?fields=Id,Status`
        );
      } catch (error) {
        if (!isHttpError(error, 404)) throw error;
      }
      if (info?.Id === ids.scratchOrgInfoId && info.Status === 'Deleted') {
        const query =
          `SELECT Id FROM ActiveScratchOrg WHERE ScratchOrgInfoId = '${escapeSoqlLiteral(ids.scratchOrgInfoId)}'` +
          (ids.activeScratchOrgId ? ` OR Id = '${escapeSoqlLiteral(ids.activeScratchOrgId)}'` : '');
        const active = await requestOrgJson(
          auth,
          'GET',
          `/services/data/v${auth.apiVersion}/query/?q=${encodeURIComponent(query)}`
        );
        if (active?.done !== true || !Array.isArray(active.records)) {
          throw new Error('Cannot confirm historical scratch deletion: incomplete ActiveScratchOrg response.');
        }
        if (active.records.length === 0) return;
      }
    }
    if (ids.activeScratchOrgId) {
      triedIds.add(ids.activeScratchOrgId);
      if (await deleteRecord('ActiveScratchOrg', ids.activeScratchOrgId)) {
        return;
      }
    }
    if (ids.scratchOrgInfoId) {
      await deleteRecord('ScratchOrgInfo', ids.scratchOrgInfoId);
    }
  };

  // A signup created before an interrupted finalize may be newer than the IDs
  // persisted on the slot. Reconcile that metadata even when stored IDs are gone.
  await tryDeleteByIds(lease);

  const poolKey = String(lease.poolKey || '').trim();
  const slotKey = String(lease.slotKey || '').trim();
  if (!poolKey || !slotKey) {
    return;
  }

  const latestInfoRecords = await queryOrgRecords(
    auth,
    [
      'SELECT Id',
      'FROM ScratchOrgInfo',
      `WHERE alvPoolKey__c = '${escapeSoqlLiteral(poolKey)}' AND alvSlotKey__c = '${escapeSoqlLiteral(slotKey)}'`,
      'ORDER BY CreatedDate DESC',
      'LIMIT 1'
    ].join(' '),
    true
  );
  const latestScratchOrgInfoId = String(latestInfoRecords[0]?.Id || '').trim();
  if (!latestScratchOrgInfoId || triedIds.has(latestScratchOrgInfoId)) {
    return;
  }

  const activeScratchRecords = await queryOrgRecords(
    auth,
    [
      'SELECT Id',
      'FROM ActiveScratchOrg',
      `WHERE ScratchOrgInfoId = '${escapeSoqlLiteral(latestScratchOrgInfoId)}'`,
      'ORDER BY CreatedDate DESC',
      'LIMIT 1'
    ].join(' '),
    true
  );
  const latestActiveScratchOrgId = String(activeScratchRecords[0]?.Id || '').trim();
  await tryDeleteByIds({
    activeScratchOrgId: latestActiveScratchOrgId || undefined,
    scratchOrgInfoId: latestScratchOrgInfoId
  });
}

async function getPoolConfig(auth: OrgAuth, poolKey: string): Promise<PoolConfigSummary | undefined> {
  const records = await queryOrgRecords(
    auth,
    [
      'SELECT SnapshotName__c, DefinitionHash__c, SeedVersion__c',
      'FROM ALV_ScratchOrgPool__c',
      `WHERE PoolKey__c = '${escapeSoqlLiteral(poolKey)}'`,
      'LIMIT 1'
    ].join(' ')
  );
  const record = records[0];
  if (!record) {
    return undefined;
  }
  const snapshotName = String(record.SnapshotName__c || '').trim();
  const definitionHash = String(record.DefinitionHash__c || '').trim();
  const seedVersion = String(record.SeedVersion__c || '').trim();
  return {
    snapshotName: snapshotName || undefined,
    definitionHash: definitionHash || undefined,
    seedVersion: seedVersion || undefined
  };
}

async function resolveEffectivePoolBaseline(
  auth: OrgAuth,
  poolKey: string,
  definition?: Record<string, unknown>
): Promise<{ definitionHash: string; seedVersion: string; snapshotName?: string }> {
  const poolConfig = await getPoolConfig(auth, poolKey);
  const snapshotName = resolvePoolSnapshotName() || poolConfig?.snapshotName;
  const seedVersion = resolvePoolSeedVersion() || poolConfig?.seedVersion || 'alv-e2e-baseline-v1';
  if (definition) {
    if (snapshotName) throw new Error('A custom scratch definition requires a pool without a snapshot.');
    return { definitionHash: createDefinitionHash(definition), seedVersion };
  }
  return {
    definitionHash: poolConfig?.definitionHash || createDefinitionHash(buildBaseScratchDefinition({ snapshotName })),
    seedVersion,
    snapshotName
  };
}

async function loginScratchOrgWithSfdxUrl(scratchAlias: string, scratchAuthUrl: string): Promise<void> {
  if (!isUsableSfdxAuthUrl(scratchAuthUrl)) {
    throw new Error('Pooled scratch-org login requires a usable SFDX authorization URL.');
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'alv-scratch-auth-'));
  const filePath = path.join(dir, 'scratch.sfdxurl');
  try {
    await writeFile(filePath, scratchAuthUrl, { encoding: 'utf8', mode: 0o600 });
    await runSfJson(['org', 'login', 'sfdx-url', '--sfdx-url-file', filePath, '--alias', scratchAlias]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function getScratchAuthUrlOrThrow(scratchAlias: string): Promise<string> {
  let scratchAuthUrl = '';
  try {
    const response = await runSfJson([
      'org',
      'auth',
      'show-sfdx-auth-url',
      '--target-org',
      scratchAlias,
      '--no-prompt'
    ]);
    const result = readSfResult(response);
    scratchAuthUrl = isUsableSecret(result.sfdxAuthUrl) ? String(result.sfdxAuthUrl).trim() : '';
  } catch {
    const display = await getOrgDisplayOrThrow(scratchAlias, { verbose: true });
    scratchAuthUrl = String(display.sfdxAuthUrl || '').trim();
  }
  if (!isUsableSfdxAuthUrl(scratchAuthUrl)) {
    throw new Error(`Scratch org '${scratchAlias}' did not return a usable SFDX authorization URL.`);
  }
  return scratchAuthUrl;
}

async function tryGetScratchAuthUrl(scratchAlias: string): Promise<string | undefined> {
  try {
    return await getScratchAuthUrlOrThrow(scratchAlias);
  } catch (error) {
    console.warn(
      `[e2e] scratch org '${scratchAlias}' did not expose an sfdxAuthUrl: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return undefined;
  }
}

function startPoolLeaseHeartbeat(
  auth: OrgAuth,
  request: PoolHeartbeatRequest,
  intervalSeconds: number
): { stop: () => Promise<void>; getFailure: () => Error | undefined; assertHealthy: () => void } {
  if (intervalSeconds <= 0) {
    return {
      stop: async () => undefined,
      getFailure: () => undefined,
      assertHealthy: () => undefined
    };
  }

  let stopped = false;
  let failureStartedAt: number | undefined;
  let leaseFailure: Error | undefined;
  let inFlight: Promise<void> | undefined;
  const leaseTtlMs = Math.max(1, request.leaseTtlSeconds) * 1000;
  const timer = setInterval(() => {
    if (stopped || leaseFailure || inFlight) {
      return;
    }
    const tickStartedAt = Date.now();
    inFlight = heartbeatPoolLease(auth, request)
      .then(() => {
        failureStartedAt = undefined;
      })
      .catch(error => {
        const detail = error instanceof Error ? error.message : String(error);
        const failureNow = Date.now();
        failureStartedAt ??= tickStartedAt;
        console.warn(`[e2e] scratch-org pool heartbeat failed for slot '${request.slotKey}': ${detail}`);
        if (failureNow - failureStartedAt >= leaseTtlMs) {
          leaseFailure = new Error(
            `Scratch-org pool lease for slot '${request.slotKey}' was lost after heartbeat failures exceeded the ${request.leaseTtlSeconds}s TTL. ${detail}`.trim()
          );
        }
      })
      .finally(() => {
        inFlight = undefined;
      });
  }, intervalSeconds * 1000);
  timer.unref?.();

  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await inFlight;
    },
    getFailure: () => leaseFailure,
    assertHealthy: () => {
      if (leaseFailure) {
        throw leaseFailure;
      }
    }
  };
}

async function ensureSingleScratchOrg(devHub: DevHubSession): Promise<ScratchOrgResult> {
  const devHubAlias = devHub.targetOrg;
  const scratchAlias = String(process.env.SF_SCRATCH_ALIAS || 'ALV_E2E_Scratch').trim();
  const durationDays = Number(process.env.SF_SCRATCH_DURATION || 1) || 1;
  const keep = shouldKeepScratchOrg();

  const existingScratch = await getOrgDisplay(scratchAlias);
  if (isReusableScratchOrg(existingScratch)) {
    const auth = await resolveOrgAuthForReady(scratchAlias);
    await waitForScratchOrgReady(scratchAlias, auth);
    console.info(`[e2e] scratch org reused for alias '${scratchAlias}'.`);
    return {
      devHubAlias,
      scratchAlias,
      created: false,
      strategy: 'single',
      cleanup: async () => {
        if (keep) {
          return;
        }
        await devHub.deleteScratch(scratchAlias);
      }
    };
  }

  if (existingScratch) {
    console.warn(
      `[e2e] scratch alias '${scratchAlias}' points to a stale org (status='${existingScratch.status || 'unknown'}', expiration='${existingScratch.expirationDate || 'unknown'}'); recreating.`
    );
    await clearStaleScratchOrg(scratchAlias);
  }

  const context = await createScratchProjectContext(buildBaseScratchDefinition(), devHub.deleteScratch);
  try {
    await runSfJson(
      [
        'org',
        'create',
        'scratch',
        '--target-dev-hub',
        devHubAlias,
        '--alias',
        scratchAlias,
        '--definition-file',
        context.defFile,
        '--duration-days',
        String(durationDays),
        '--wait',
        '15'
      ],
      { cwd: context.cwd, env: scratchSignupEnv(devHub.env) }
    );
    await devHub.publishScratch(scratchAlias);
    const auth = await resolveOrgAuthForReady(scratchAlias, { forceRefresh: true });
    await waitForScratchOrgReady(scratchAlias, auth);

    if (!auth) {
      await resolveOrgAuthForReady(scratchAlias, { forceRefresh: true });
    }
  } catch (error) {
    await context.cleanup(!keep, scratchAlias);
    throw new Error(safeSfFailureMessage(error, `Scratch setup failed for '${scratchAlias}'.`));
  }

  console.info(`[e2e] scratch org created for alias '${scratchAlias}'.`);
  return {
    devHubAlias,
    scratchAlias,
    created: true,
    strategy: 'single',
    cleanup: async () => {
      await context.cleanup(!keep, scratchAlias);
    }
  };
}

type DeniedPoolSlot = { slotKey: string; reason: string; release: () => Promise<void> };

async function ensurePooledScratchOrg(
  devHub: DevHubSession,
  definition?: Record<string, unknown>
): Promise<ScratchOrgResult> {
  const devHubAuth = await getOrgAuth(devHub.targetOrg, { forceRefresh: true, env: devHub.env });
  const requestedBaseline = await resolveEffectivePoolBaseline(devHubAuth, resolvePoolKey(), definition);
  // Acquire assigns the lowest free slot needing a scratch org, so a released denied slot would come straight
  // back. Each one stays leased until this runner holds a slot it can use.
  const deniedSlots: DeniedPoolSlot[] = [];
  try {
    for (;;) {
      const slot = await leasePoolSlot(devHub, devHubAuth, requestedBaseline, definition);
      if (!('reason' in slot)) {
        return slot;
      }
      console.warn(`[e2e] scratch-org pool skipped slot '${slot.slotKey}': ${slot.reason}`);
      deniedSlots.push(slot);
    }
  } catch (error) {
    if (deniedSlots.length === 0) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${detail} Skipped ${deniedSlots.map(slot => `slot '${slot.slotKey}' (${slot.reason})`).join(', ')}`
    );
  } finally {
    await Promise.all(deniedSlots.map(slot => slot.release()));
  }
}

async function leasePoolSlot(
  devHub: DevHubSession,
  devHubAuth: OrgAuth,
  requestedBaseline: Awaited<ReturnType<typeof resolveEffectivePoolBaseline>>,
  definition?: Record<string, unknown>
): Promise<ScratchOrgResult | DeniedPoolSlot> {
  const devHubAlias = devHub.targetOrg;
  const poolKey = resolvePoolKey();
  const leaseTtlSeconds = resolvePoolLeaseTtlSeconds();
  const acquireRequest: PoolAcquireRequest = {
    poolKey,
    leaseOwner: resolvePoolLeaseOwner(),
    leaseTtlSeconds,
    definitionHash: requestedBaseline.definitionHash,
    seedVersion: requestedBaseline.seedVersion,
    minRemainingMinutes: resolvePoolMinRemainingMinutes()
  };

  const lease = await acquirePoolLeaseWithRetry(devHubAuth, acquireRequest);
  const slotKey = String(lease.slotKey || '').trim();
  const scratchAlias = String(lease.scratchAlias || '').trim();
  const leaseToken = String(lease.leaseToken || '').trim();
  if (!slotKey || !scratchAlias || !leaseToken) {
    const missingFields = [
      !slotKey ? 'slotKey' : '',
      !scratchAlias ? 'scratchAlias' : '',
      !leaseToken ? 'leaseToken' : ''
    ].filter(Boolean);
    const errorMessage = `Scratch-org pool acquire response was missing ${missingFields.join(', ')}.`;
    await tryReleaseIncompletePoolLease(devHubAuth, poolKey, lease, errorMessage);
    throw new Error(errorMessage);
  }

  const heartbeatIntervalSeconds = resolvePoolHeartbeatSeconds(leaseTtlSeconds);
  const heartbeat = startPoolLeaseHeartbeat(
    devHubAuth,
    {
      poolKey,
      slotKey,
      leaseToken,
      leaseTtlSeconds
    },
    heartbeatIntervalSeconds
  );
  let preservePreviousScratch = false;

  const cleanup = async (options?: ScratchOrgCleanupOptions) => {
    await heartbeat.stop();
    const heartbeatFailure = heartbeat.getFailure();
    let resolvedScratchAuthUrl: string | undefined;
    let needsRecreate = options?.needsRecreate ?? Boolean(heartbeatFailure);
    const success = options?.success ?? !heartbeatFailure;
    const errorMessage = options?.errorMessage || (heartbeatFailure ? heartbeatFailure.message : undefined);
    const lastRunResult =
      options?.lastRunResult || (success ? 'completed' : heartbeatFailure ? 'lease-lost' : 'failed');
    if (preservePreviousScratch) {
      needsRecreate = false;
      resolvedScratchAuthUrl = lease.scratchAuthUrl;
    } else if (!needsRecreate) {
      resolvedScratchAuthUrl = await tryGetScratchAuthUrl(scratchAlias);
      if (!resolvedScratchAuthUrl) {
        needsRecreate = true;
      }
    }
    try {
      await releasePoolLease(devHubAuth, {
        poolKey,
        slotKey,
        leaseToken,
        success,
        needsRecreate,
        errorMessage,
        lastRunResult,
        scratchAuthUrl: resolvedScratchAuthUrl
      });
    } catch (error) {
      console.warn(
        `[e2e] scratch-org pool release failed for slot '${slotKey}': ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  try {
    let created = false;
    let readyAuth: OrgAuth | undefined;
    let scratchAuthUrl: string | undefined;
    const shouldCreate = Boolean(lease.needsCreate);
    const effectiveSnapshotName = lease.snapshotName || requestedBaseline.snapshotName;
    const effectiveDefinitionHash = requestedBaseline.definitionHash;
    const effectiveSeedVersion = requestedBaseline.seedVersion;

    if (!shouldCreate && lease.scratchAuthUrl) {
      try {
        await loginScratchOrgWithSfdxUrl(scratchAlias, lease.scratchAuthUrl);
        await getOrgDisplayOrThrow(scratchAlias);
        readyAuth = await resolveOrgAuthForReady(scratchAlias, { forceRefresh: true });
        await waitForScratchOrgReady(scratchAlias, readyAuth);
        scratchAuthUrl = (await tryGetScratchAuthUrl(scratchAlias)) || lease.scratchAuthUrl;
        await finalizePoolLease(devHubAuth, {
          poolKey,
          slotKey,
          leaseToken,
          definitionHash: effectiveDefinitionHash,
          seedVersion: effectiveSeedVersion,
          created: false,
          lastRunResult: 'reused',
          scratchAuthUrl
        });
        console.info(`[e2e] scratch-org pool slot '${slotKey}' reused scratch '${scratchAlias}'.`);
      } catch (error) {
        if (isHttpError(error, 409)) {
          throw error;
        }
        readyAuth = undefined;
        scratchAuthUrl = undefined;
        console.warn(
          `[e2e] scratch-org pool slot '${slotKey}' could not reuse scratch '${scratchAlias}': ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    if (!readyAuth) {
      preservePreviousScratch = true;
      if (!envFlag('CI')) {
        throw new SlotRecreateRefusedError(
          `Scratch-org pool slot '${slotKey}' needs a new scratch org, and only CI may create one, ` +
            'because CI cannot delete a scratch org that another identity owns. Retry after Slot Recovery restores a healthy slot, or unset SF_SCRATCH_POOL_NAME and ' +
            'SF_SCRATCH_STRATEGY to use the single scratch.'
        );
      }
      created = true;
      await deleteExistingPooledScratch(devHubAuth, lease);
      preservePreviousScratch = false;

      await clearStaleScratchOrg(scratchAlias);

      const durationDays = Math.max(
        1,
        Number(lease.scratchDurationDays || process.env.SF_SCRATCH_DURATION || 30) || 30
      );
      const context = await createScratchProjectContext(
        buildPoolScratchDefinition({
          poolKey,
          slotKey,
          definitionHash: effectiveDefinitionHash,
          seedVersion: effectiveSeedVersion,
          snapshotName: effectiveSnapshotName,
          definition
        })
      );
      try {
        await runSfJson(
          [
            'org',
            'create',
            'scratch',
            '--target-dev-hub',
            devHubAlias,
            '--alias',
            scratchAlias,
            '--definition-file',
            context.defFile,
            '--duration-days',
            String(durationDays),
            '--wait',
            '15'
          ],
          { cwd: context.cwd, env: scratchSignupEnv(devHub.env) }
        );
        await devHub.publishScratch(scratchAlias);
      } finally {
        await context.cleanup(false, scratchAlias);
      }

      await getOrgDisplayOrThrow(scratchAlias);
      readyAuth = await resolveOrgAuthForReady(scratchAlias, { forceRefresh: true });
      await waitForScratchOrgReady(scratchAlias, readyAuth);
      scratchAuthUrl = await getScratchAuthUrlOrThrow(scratchAlias);
      await finalizePoolLease(devHubAuth, {
        poolKey,
        slotKey,
        leaseToken,
        definitionHash: effectiveDefinitionHash,
        seedVersion: effectiveSeedVersion,
        created: true,
        lastRunResult: 'created',
        scratchAuthUrl
      });
      console.info(`[e2e] scratch-org pool slot '${slotKey}' created scratch '${scratchAlias}'.`);
    }

    return {
      devHubAlias,
      scratchAlias,
      created,
      strategy: 'pool',
      slotKey,
      leaseToken,
      cleanup,
      assertLeaseHealthy: () => {
        heartbeat.assertHealthy();
      }
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const release = () => cleanup({ success: false, needsRecreate: true, lastRunResult: 'failed', errorMessage });
    const releaseUnchanged = () => cleanup({ success: true, lastRunResult: 'recreate-refused', errorMessage });
    if (error instanceof ScratchDeleteDeniedError) {
      return { slotKey, reason: errorMessage, release };
    }
    await (error instanceof SlotRecreateRefusedError ? releaseUnchanged() : release());
    throw error;
  }
}

export async function ensureScratchOrg(
  options: { poolDefinition?: Record<string, unknown> } = {}
): Promise<ScratchOrgResult> {
  return await timeE2eStep('scratch.ensure', async () => {
    const strategy = resolveScratchStrategy();
    if (options.poolDefinition && strategy !== 'pool') {
      throw new Error('A custom scratch definition requires a dedicated scratch-org pool.');
    }
    const devHub = await authenticateDevHub(resolveDevHubConfig(process.env, { allowLocalAlias: true }), runSfJson);
    try {
      const result =
        strategy === 'pool'
          ? await ensurePooledScratchOrg(devHub, options.poolDefinition)
          : await ensureSingleScratchOrg(devHub);
      return {
        ...result,
        cleanup: async options => {
          try {
            await result.cleanup(options);
          } finally {
            await devHub.cleanup();
          }
        }
      };
    } catch (error) {
      await devHub.cleanup();
      throw error;
    }
  });
}
