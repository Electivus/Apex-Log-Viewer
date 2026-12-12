import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { link, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import type { CustomLogSourceShape } from '@alv/core/contracts';
import { envVars, SfProject } from '@salesforce/core';
import { Flags } from '@salesforce/sf-plugins-core';

import { core } from './core.js';

const SHAPE_CAPTURES = {
  transactions: false,
  entries: false,
  events: true
} as const satisfies Record<CustomLogSourceShape, boolean>;

export const serviceFlags = {
  'target-org': Flags.string({
    char: 'o',
    required: true,
    summary: 'Explicit org username or alias. Use the same spelling for status and stop.'
  }),
  source: Flags.string({
    required: true,
    summary: 'Explicit event source ID from "sf electivus custom-log sources".'
  })
};

type ServiceAction = 'start' | 'status' | 'stop';
type Service = {
  projectRoot: string;
  targetOrg: string;
  source: string;
  label: string;
  plistPath: string;
  logPath: string;
};
type Registration = { state: 'idle'; lastExitCode?: number } | { state: 'running'; pid: number };
export type ServiceResult = Service &
  (
    | { state: 'absent'; installed: false }
    | { state: 'unloaded'; installed: true }
    | (Registration & { installed: boolean })
  );

export const serviceSystem = {
  platform: () => process.platform,
  uid: () => process.getuid?.(),
  accountHome: () => userInfo().homedir,
  authHome: homedir,
  cwd: () => process.cwd(),
  execPath: () => process.execPath,
  genericKeychain: () => envVars.getBoolean('SF_USE_GENERIC_UNIX_KEYCHAIN'),
  plist: (input: string) =>
    execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input, encoding: 'utf8', stdio: 'pipe' }),
  launchctl: (args: string[]) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' })
};

function launchError(operation: string, result: ReturnType<typeof serviceSystem.launchctl>): Error {
  const detail = result.error?.message ?? (result.stderr?.trim() || `exit ${result.status ?? result.signal}`);
  return new Error(
    `launchctl ${operation} failed (${detail}). Run this command as the macOS user signed in to the desktop.`
  );
}

function findRegistration(job: string, requireGui = false): Registration | undefined {
  const result = serviceSystem.launchctl(['print', job]);
  if (result.status === 113 || (result.status === 112 && !requireGui)) return undefined;
  if (result.status !== 0) throw launchError('print', result);

  const pid = /^\tpid = ([1-9]\d*)$/m.exec(result.stdout)?.[1];
  if (pid) return { state: 'running', pid: Number(pid) };
  const exitCode = /^\tlast exit code = (-?\d+)$/m.exec(result.stdout)?.[1];
  return exitCode === undefined ? { state: 'idle' } : { state: 'idle', lastExitCode: Number(exitCode) };
}

function readStatus(service: Service, job: string, requireGui = false): ServiceResult {
  const registration = findRegistration(job, requireGui);
  const installed = lstatSync(service.plistPath, { throwIfNoEntry: false }) !== undefined;
  if (registration) return { ...service, installed, ...registration };
  return installed ? { ...service, installed, state: 'unloaded' } : { ...service, installed, state: 'absent' };
}

function networkEnvironment(env: NodeJS.ProcessEnv, cwd: string): Record<string, string> {
  const network: Record<string, string> = {};
  const unsafe = (name: string, guidance: string) =>
    new Error(
      `Cannot save ${name} in a login service. ${guidance} Or run "sf electivus custom-log capture --follow -o <org> --source <source>" in the foreground.`
    );
  for (const name of ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy']) {
    const value = env[name];
    if (value === undefined) continue;
    const endpoint = value.trim();
    if (value !== '') {
      const url = URL.parse(endpoint);
      const bareProxy = /^(?:https?|socks5?):\/\/(?:[\w-]+(?:\.[\w-]+)*\.?|\[[\da-f:.]+\])(?::\d+)?\/?$/i;
      if (!url?.hostname || url.port === '0' || !bareProxy.test(endpoint)) {
        throw unsafe(name, 'Use a proxy URL without credentials, a path, a query or a fragment.');
      }
    }
    network[name] = endpoint;
  }
  for (const name of ['NO_PROXY', 'no_proxy']) {
    const value = env[name];
    if (value === undefined) continue;
    if (value.split(/[,\s]+/).some(host => host && !/^[\w.*:[\]-]+(?:\/\d+)?$/.test(host))) {
      throw unsafe(name, 'List hosts, not URLs or credentials.');
    }
    network[name] = value;
  }
  if (env.NODE_EXTRA_CA_CERTS) {
    if (env.NODE_EXTRA_CA_CERTS.includes('://')) throw unsafe('NODE_EXTRA_CA_CERTS', 'Use a local certificate file.');
    network.NODE_EXTRA_CA_CERTS = path.resolve(cwd, env.NODE_EXTRA_CA_CERTS);
  }
  if (env.NODE_USE_SYSTEM_CA === '1') network.NODE_USE_SYSTEM_CA = '1';
  return network;
}

async function install(file: string, contents: string): Promise<boolean> {
  const directory = path.dirname(file);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(path.join(directory, '.electivus-'));
  try {
    const candidate = path.join(staging, 'agent.plist');
    await writeFile(candidate, contents, { mode: 0o600 });
    await link(candidate, file);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function runCustomLogService(
  action: ServiceAction,
  flags: { 'target-org': string; source: string }
): Promise<ServiceResult> {
  const targetOrg = flags['target-org'];
  const source = flags.source;
  if (!targetOrg.trim() || !source.trim()) throw new Error('Pass a nonblank --target-org and --source.');
  const uid = serviceSystem.uid();
  if (serviceSystem.platform() !== 'darwin' || uid === undefined) {
    throw new Error(
      'Custom Logs services require macOS. Use "sf electivus custom-log capture --follow -o <org> --source <source>" in the foreground.'
    );
  }

  const cwd = serviceSystem.cwd();
  const projectRoot = await realpath(await SfProject.resolveProjectPath(cwd));
  const accountHome = serviceSystem.accountHome();
  const key = createHash('sha256')
    .update(JSON.stringify([projectRoot, targetOrg, source]))
    .digest('hex');
  const label = `com.electivus.custom-logs.${key.slice(0, 32)}`;
  const plistPath = path.join(accountHome, 'Library', 'LaunchAgents', `${label}.plist`);
  const logPath = path.join(accountHome, 'Library', 'Logs', 'Electivus', 'CustomLogs', `${label}.log`);
  const service = { projectRoot, targetOrg, source, label, plistPath, logPath };
  const domain = `gui/${uid}`;
  const job = `${domain}/${label}`;
  const current = readStatus(service, job, action === 'start');

  if (action === 'stop') {
    if (current.state === 'running' || current.state === 'idle') {
      const result = serviceSystem.launchctl(['bootout', job]);
      const deadline = Date.now() + 30_000;
      while (findRegistration(job)) {
        if (result.status !== 0) throw launchError('bootout', result);
        if (Date.now() >= deadline)
          throw new Error('macOS is still unloading the job. Check service status and retry stop.');
        await delay(100);
      }
    }
    await rm(plistPath, { force: true });
    return readStatus(service, job);
  }
  if (action === 'status' || current.state !== 'absent') return current;

  const network = networkEnvironment(process.env, cwd);
  await (await SfProject.resolve(projectRoot)).retrieveSfProjectJson();
  const { username } = await core.org.resolve({ targetOrg });
  const { sources } = await core.customLog.sources({ projectDir: projectRoot, targetOrg: username });
  if (
    !sources.some(
      candidate => candidate.id === source && SHAPE_CAPTURES[candidate.shape] && candidate.state === 'ready'
    )
  ) {
    throw new Error(
      `"${source}" is not a ready event source. Run "sf electivus custom-log sources -o <org>" in this project to check its configuration.`
    );
  }

  const program = [
    serviceSystem.execPath(),
    await realpath(fileURLToPath(new URL('../bin/run.js', import.meta.url))),
    'electivus',
    'custom-log',
    'capture',
    '--follow',
    '--service-mode',
    `--target-org=${username}`,
    `--source=${source}`
  ];
  await mkdir(path.dirname(logPath), { recursive: true, mode: 0o700 });
  await (await open(logPath, 'a', 0o600)).close();

  const contents = serviceSystem.plist(
    JSON.stringify({
      Label: label,
      ProgramArguments: program,
      WorkingDirectory: projectRoot,
      RunAtLoad: true,
      KeepAlive: { Crashed: true },
      ThrottleInterval: 300,
      StandardOutPath: '/dev/null',
      StandardErrorPath: logPath,
      EnvironmentVariables: {
        ...network,
        HOME: serviceSystem.authHome(),
        ...(serviceSystem.genericKeychain() && { SF_USE_GENERIC_UNIX_KEYCHAIN: 'true' })
      }
    })
  );
  if (!(await install(plistPath, contents))) return readStatus(service, job);

  const result = serviceSystem.launchctl(['bootstrap', domain, plistPath]);
  const after = readStatus(service, job);
  if (result.status === 0 || after.state === 'running' || after.state === 'idle') return after;

  await rm(plistPath, { force: true });
  throw launchError('bootstrap', result);
}
