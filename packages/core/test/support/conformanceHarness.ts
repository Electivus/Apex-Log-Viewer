import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import Ajv2020 from 'ajv/dist/2020.js';

import { AlvError, ApexLogLifecycleError, createApexLogViewerCore } from '../../src/index.ts';
import type { CustomLogEntryParams, CustomLogGetParams, CustomLogListParams } from '../../src/customLogs/contracts.ts';
import type { ApexLogRemote } from '../../src/logLifecycle.ts';
import { authSourceDouble } from './salesforceDouble.ts';

type JsonObject = Record<string, unknown>;

type WorkspaceFile = {
  path: string;
  content: string;
};

type ProcessResponse = { exitCode: number; stdout: string; stderr: string };

type HttpResponse = { status: number; headers: Record<string, string>; body?: unknown };

type ScriptedInteraction<TRequest, TResponse> = {
  id: string;
  request: TRequest;
} & ({ response: TResponse; responses?: never } | { response?: never; responses: TResponse[] });

type ProcessRequest = { executable: string; arguments: string[]; cwd?: string };
type HttpRequest = { method: string; url: string; headers?: Record<string, string>; body?: unknown };
type ProcessInteraction = ScriptedInteraction<ProcessRequest, ProcessResponse>;
type HttpInteraction = ScriptedInteraction<HttpRequest, HttpResponse>;

type QueuedInteraction<TRequest, TResponse> = {
  id: string;
  request: TRequest;
  responses: TResponse[];
};

type ConformanceScenario = {
  schemaVersion: '1.0';
  id: string;
  description: string;
  operation: string;
  request: JsonObject;
  workspace: { before: WorkspaceFile[]; after: WorkspaceFile[] };
  doubles: { process: ProcessInteraction[]; http: HttpInteraction[] };
  expected: { result: unknown } | { failure: { code: string; message?: string } };
};

const workspaceToken = '<workspace>';
const corpusRoot = path.resolve(__dirname, '../../../../test/conformance/v1');

// A string as it is, a number, bigint or boolean as String writes it, and '' for anything else.
// String(value) writes an object as '[object Object]' and null as 'null'.
function textOf(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
    case 'boolean':
      return String(value);
    default:
      return '';
  }
}

function replaceWorkspaceToken(value: unknown, workspaceRoot: string): unknown {
  if (Array.isArray(value)) return value.map(item => replaceWorkspaceToken(item, workspaceRoot));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceWorkspaceToken(item, workspaceRoot)])
    );
  }
  if (typeof value === 'string') return value.replaceAll(workspaceToken, workspaceRoot);
  return value;
}

function normalizeWorkspacePaths(value: unknown, workspaceRoot: string): unknown {
  if (Array.isArray(value)) return value.map(item => normalizeWorkspacePaths(item, workspaceRoot));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeWorkspacePaths(item, workspaceRoot)])
    );
  }
  if (typeof value !== 'string') return value;
  const normalized = value.replaceAll('\\', '/');
  const normalizedRoot = workspaceRoot.replaceAll('\\', '/').replace(/\/$/, '');
  return normalized === normalizedRoot
    ? workspaceToken
    : normalized.startsWith(`${normalizedRoot}/`)
      ? `${workspaceToken}${normalized.slice(normalizedRoot.length)}`
      : value;
}

function queueInteractions<TRequest, TResponse>(
  interactions: ScriptedInteraction<TRequest, TResponse>[]
): QueuedInteraction<TRequest, TResponse>[] {
  return interactions.map(interaction => ({
    id: interaction.id,
    request: structuredClone(interaction.request),
    responses: structuredClone(interaction.responses ?? [interaction.response!])
  }));
}

function takeMatching<TRequest, TResponse>(
  remaining: QueuedInteraction<TRequest, TResponse>[],
  request: TRequest,
  boundary: string
): TResponse {
  const index = remaining.findIndex(interaction => {
    try {
      assert.deepEqual(interaction.request, request);
      return true;
    } catch {
      return false;
    }
  });
  assert.notEqual(index, -1, `unexpected ${boundary} request: ${JSON.stringify(request)}`);
  const interaction = remaining[index]!;
  const response = interaction.responses.shift();
  assert.notEqual(response, undefined, `exhausted ${boundary} responses for interaction ${interaction.id}`);
  if (interaction.responses.length === 0) remaining.splice(index, 1);
  return response!;
}

function assertUnambiguousRequests<TInteraction extends { id: string; request: unknown }>(
  interactions: TInteraction[],
  boundary: string
): void {
  for (const [index, interaction] of interactions.entries()) {
    const duplicate = interactions
      .slice(0, index)
      .find(candidate => isDeepStrictEqual(candidate.request, interaction.request));
    assert.equal(
      duplicate,
      undefined,
      `ambiguous ${boundary} request shared by interactions ${duplicate?.id} and ${interaction.id}`
    );
  }
}

class ScriptedProcessDouble {
  readonly #remaining: QueuedInteraction<ProcessRequest, ProcessResponse>[];

  public constructor(interactions: ProcessInteraction[]) {
    assertUnambiguousRequests(interactions, 'process');
    this.#remaining = queueInteractions<ProcessRequest, ProcessResponse>(interactions);
  }

  public run(request: ProcessRequest): ProcessResponse {
    return takeMatching(this.#remaining, request, 'process');
  }

  public assertSatisfied(): void {
    assert.deepEqual(
      this.#remaining.map(interaction => interaction.id),
      [],
      'unconsumed process interactions'
    );
  }
}

class ScriptedHttpDouble {
  readonly #remaining: QueuedInteraction<HttpRequest, HttpResponse>[];

  public constructor(interactions: HttpInteraction[]) {
    assertUnambiguousRequests(interactions, 'HTTP');
    this.#remaining = queueInteractions<HttpRequest, HttpResponse>(interactions);
  }

  public request(request: HttpRequest): HttpResponse {
    return takeMatching(this.#remaining, request, 'HTTP');
  }

  public assertSatisfied(): void {
    assert.deepEqual(
      this.#remaining.map(interaction => interaction.id),
      [],
      'unconsumed HTTP interactions'
    );
  }
}

function strictRemote(
  processDouble: ScriptedProcessDouble,
  httpDouble: ScriptedHttpDouble,
  workspaceRoot: string
): ApexLogRemote {
  let connection: { username: string; instanceUrl: string; accessToken: string; apiVersion: string } | undefined;
  return {
    async resolveOrg(targetOrg) {
      const response = processDouble.run({
        executable: 'sf',
        arguments: ['org', 'display', '--target-org', String(targetOrg || ''), '--json'],
        cwd: workspaceRoot
      });
      assert.equal(response.exitCode, 0, `sf org display failed: ${response.stderr}`);
      const envelope = JSON.parse(response.stdout) as {
        status?: number;
        result?: Record<string, unknown>;
      };
      const result = envelope.result;
      assert.equal(envelope.status, 0, 'sf org display returned a failure envelope');
      assert.ok(result, 'sf org display omitted its result');
      connection = {
        username: textOf(result.username || ''),
        instanceUrl: textOf(result.instanceUrl || '').replace(/\/+$/, ''),
        accessToken: textOf(result.accessToken || ''),
        apiVersion: textOf(result.apiVersion || '63.0')
      };
      assert.ok(connection.username, 'sf org display omitted username');
      assert.ok(connection.instanceUrl, 'sf org display omitted instanceUrl');
      assert.ok(connection.accessToken, 'sf org display omitted accessToken');
      return { username: connection.username, instanceUrl: connection.instanceUrl };
    },
    async listLogs(request) {
      assert.ok(connection, 'log listing requires resolved connection material');
      assert.equal(request.org.username, connection.username);
      const soql =
        'SELECT Id, StartTime, Operation, Application, Status, LogLength, LogUser.Name FROM ApexLog ' +
        `ORDER BY StartTime DESC NULLS LAST, Id DESC LIMIT ${request.limit}`;
      const response = httpDouble.request({
        method: 'GET',
        url: `${connection.instanceUrl}/services/data/v${connection.apiVersion}/tooling/query?q=${encodeURIComponent(soql)}`,
        headers: {
          Authorization: `Bearer ${connection.accessToken}`
        }
      });
      assert.ok(response.status >= 200 && response.status < 300, `Tooling request failed with ${response.status}`);
      const body = typeof response.body === 'string' ? JSON.parse(response.body) : response.body;
      const records = (body as { records?: Array<Record<string, unknown>> } | undefined)?.records ?? [];
      return records.map(record => ({
        logId: textOf(record.Id || ''),
        ...(record.StartTime === undefined ? {} : { startTime: textOf(record.StartTime) }),
        ...(record.Operation === undefined ? {} : { operation: textOf(record.Operation) }),
        ...(record.Application === undefined ? {} : { application: textOf(record.Application) }),
        ...(record.Status === undefined ? {} : { status: textOf(record.Status) }),
        ...(record.LogLength === undefined ? {} : { logLength: Number(record.LogLength) }),
        ...(record.LogUser && typeof record.LogUser === 'object'
          ? { logUser: { name: textOf((record.LogUser as Record<string, unknown>).Name || '') } }
          : {})
      }));
    },
    async readBody(request) {
      httpDouble.request({ method: 'GET', url: `conformance://logs/${request.logId}/body` });
      throw new Error('The initial corpus does not define remote log reads.');
    }
  };
}

async function writeWorkspace(root: string, files: WorkspaceFile[]): Promise<void> {
  for (const file of files) {
    const destination = path.resolve(root, file.path);
    const relative = path.relative(root, destination);
    assert.ok(
      relative && !relative.startsWith('..') && !path.isAbsolute(relative),
      `unsafe workspace path: ${file.path}`
    );
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, file.content, 'utf8');
  }
}

async function readWorkspace(root: string, current = root): Promise<WorkspaceFile[]> {
  const entries = await fs.readdir(current, { withFileTypes: true });
  const files: WorkspaceFile[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const absolutePath = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...(await readWorkspace(root, absolutePath)));
    else if (entry.isFile()) {
      files.push({
        path: path.relative(root, absolutePath).replaceAll('\\', '/'),
        content: await fs.readFile(absolutePath, 'utf8')
      });
    }
  }
  return files;
}

function sortedWorkspace(files: WorkspaceFile[]): WorkspaceFile[] {
  return [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

async function executeScenario(scenario: ConformanceScenario, workspaceRoot: string): Promise<unknown> {
  const doubles = replaceWorkspaceToken(scenario.doubles, workspaceRoot) as ConformanceScenario['doubles'];
  const processDouble = new ScriptedProcessDouble(doubles.process);
  const httpDouble = new ScriptedHttpDouble(doubles.http);
  const core = createApexLogViewerCore({
    auth: authSourceDouble(),
    apexLogRemote: strictRemote(processDouble, httpDouble, workspaceRoot)
  });
  const request = replaceWorkspaceToken(scenario.request, workspaceRoot) as JsonObject;

  try {
    let result: unknown;
    switch (scenario.operation) {
      case 'log.status':
        result = await core.log.status(request);
        break;
      case 'log.list':
        result = await core.log.list(request);
        break;
      case 'log.resolve':
        result = await core.log.resolve(request as { workspaceRoot: string; targetOrg: string; logId: string });
        break;
      case 'log.triage':
        result = await core.log.triage(
          request as {
            username: string;
            logIds: string[];
            logStartTimes?: Record<string, string>;
            workspaceRoot: string;
          }
        );
        break;
      case 'customLog.list':
        result = await core.customLog.list(request as unknown as CustomLogListParams);
        break;
      case 'customLog.get':
        result = await core.customLog.get(request as unknown as CustomLogGetParams);
        break;
      case 'customLog.entry':
        result = await core.customLog.entry(request as unknown as CustomLogEntryParams);
        break;
      default:
        assert.fail(`unsupported TypeScript conformance operation: ${scenario.operation}`);
    }
    return {
      result: JSON.parse(JSON.stringify(normalizeWorkspacePaths(result, workspaceRoot)))
    };
  } catch (error) {
    const code =
      error instanceof AlvError || error instanceof ApexLogLifecycleError
        ? error.code
        : `UNCLASSIFIED_${error instanceof Error ? error.name : 'ERROR'}`;
    return {
      failure: {
        code,
        ...('failure' in scenario.expected && scenario.expected.failure.message && error instanceof Error
          ? { message: error.message }
          : {})
      }
    };
  } finally {
    await core.dispose();
    processDouble.assertSatisfied();
    httpDouble.assertSatisfied();
  }
}

async function loadScenarios(): Promise<ConformanceScenario[]> {
  const schema = JSON.parse(await fs.readFile(path.join(corpusRoot, 'schemas', 'scenario.schema.json'), 'utf8'));
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
  const scenarioDirectory = path.join(corpusRoot, 'scenarios');
  const scenarioFiles = (await fs.readdir(scenarioDirectory)).filter(file => file.endsWith('.json')).sort();
  assert.ok(scenarioFiles.length > 0, 'the v1 conformance corpus must contain scenarios');

  return Promise.all(
    scenarioFiles.map(async file => {
      const scenario = JSON.parse(await fs.readFile(path.join(scenarioDirectory, file), 'utf8'));
      assert.equal(
        validate(scenario),
        true,
        `${file} does not match the v1 schema: ${JSON.stringify(validate.errors)}`
      );
      return scenario as ConformanceScenario;
    })
  );
}

/**
 * Custom Logs resolve `targetOrg` through the Salesforce SDK's state aggregator, which reads the
 * user's home. A throwaway home keeps the corpus hermetic: a username matches no alias and resolves as is.
 */
async function withIsolatedSalesforceHome<T>(run: () => Promise<T>): Promise<T> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-conformance-sf-home-'));
  const names = ['HOME', 'USERPROFILE', 'SF_DISABLE_LOG_FILE', 'SF_DISABLE_DNS_CHECK'] as const;
  const saved = names.map(name => [name, process.env[name]] as const);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.SF_DISABLE_LOG_FILE = 'true';
  process.env.SF_DISABLE_DNS_CHECK = 'true';
  try {
    return await run();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fs.rm(home, { recursive: true, force: true });
  }
}

export async function runTypeScriptConformance(): Promise<void> {
  await withIsolatedSalesforceHome(runScenarios);
}

async function runScenarios(): Promise<void> {
  for (const scenario of await loadScenarios()) {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), `alv-conformance-ts-${scenario.id}-`));
    try {
      await writeWorkspace(workspaceRoot, scenario.workspace.before);
      const outcome = await executeScenario(scenario, workspaceRoot);
      assert.deepEqual(outcome, scenario.expected, scenario.description);
      assert.deepEqual(
        sortedWorkspace(await readWorkspace(workspaceRoot)),
        sortedWorkspace(scenario.workspace.after),
        `${scenario.id} workspace effects`
      );
    } finally {
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  }
}
