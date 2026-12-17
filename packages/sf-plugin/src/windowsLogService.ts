import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ServiceAction, ServiceScope, WindowsService, WindowsServiceResult } from './customLogService.js';
import {
  askWorker,
  bind,
  endpoint,
  launchWindowsWorker,
  readWindowsJob,
  windowsJobFile,
  workerLog,
  type WindowsJob
} from './windowsLogProcess.js';
import { absolutePath, checkRunPolicy, readRunValue, registry, runKey, winError } from './windowsLogSystem.js';
import { findShortcut, removeShortcut } from './windowsShortcut.js';

export const windowsServiceSystem = {
  dataHome: () => process.env.LOCALAPPDATA,
  workerPath: () => fileURLToPath(new URL('./windowsLogWorker.js', import.meta.url))
};

async function registration(file: string, label: string, job: WindowsJob | undefined) {
  if (!job || 'startupPath' in job) {
    const shortcut = await findShortcut(file, job?.startupPath);
    if (shortcut) return { startupPath: shortcut, installed: true };
    if (job) return { startupPath: job.startupPath, installed: false };
  }

  const value = await readRunValue(label, job?.runCommand);
  if (value !== undefined && value !== job?.runCommand) {
    throw winError('The Windows Run value for this service belongs to another installation. It was not changed.');
  }
  return { startupPath: runKey + '\\' + label, installed: value !== undefined };
}

async function readStatus(
  service: WindowsService,
  job: WindowsJob | undefined,
  installed: boolean
): Promise<WindowsServiceResult> {
  const response = job && (await askWorker(job.id, 'status'));
  if (response !== undefined) {
    if (!/^[1-9]\d*$/.test(response)) throw new Error('Invalid status from the Custom Logs worker.');
    return { ...service, state: 'running', installed, pid: Number(response) };
  }
  if (!installed) return { ...service, state: 'absent', installed };
  return { ...service, state: job ? 'idle' : 'unloaded', installed };
}

async function removeService(service: WindowsService, file: string, job: WindowsJob | undefined) {
  const { startupPath, installed } = await registration(file, service.label, job);
  if (installed && job && 'runCommand' in job) {
    await registry('delete', runKey, '/v', service.label, '/f');
  } else if (installed) {
    await removeShortcut(startupPath, file, job?.id);
  }
  const stopped = job && (await askWorker(job.id, 'stop'));
  if (stopped !== undefined && stopped !== 'stopped')
    throw new Error('The Custom Logs worker did not confirm shutdown.');
  await rm(file, { force: true });
  return { ...service, state: 'absent', installed: false } satisfies WindowsServiceResult;
}

export async function openWindowsCommandLock(id: string) {
  const lock = createServer(socket => socket.destroy());
  await bind(lock, endpoint(id));
  return lock;
}

export async function runWindowsLogService(
  action: ServiceAction,
  scope: ServiceScope,
  runtime: { node: string; authHome: () => string },
  prepare: () => Promise<{ username: string; network: Record<string, string> }>
): Promise<WindowsServiceResult> {
  const key = scope.label.slice(-32);
  const file = windowsJobFile(windowsServiceSystem.dataHome(), key);
  const previous = await readWindowsJob(file);
  const service = { ...scope, startupPath: runKey + '\\' + scope.label, logPath: workerLog(file) };
  if (action === 'stop') return removeService(service, file, previous);
  const { startupPath, installed } = await registration(file, scope.label, previous);
  const current = await readStatus({ ...service, startupPath }, previous, installed);
  if (action === 'status' || current.state !== 'absent') return current;

  const worker = windowsServiceSystem.workerPath();
  const id = randomBytes(16).toString('hex');
  const runCommand = `"${runtime.node}" "${worker}" login ${key} ${id}`;
  if (!absolutePath(runtime.node) || !absolutePath(worker) || /["\0\r\n]|%[^%]+%/.test(runtime.node + worker)) {
    throw winError('Cannot represent the Windows login command safely.');
  }
  if (runCommand.length > 260) throw winError('The Windows Run command exceeds 260 characters.');
  await checkRunPolicy();
  const { username, network } = await prepare();
  const job = {
    id,
    projectRoot: scope.projectRoot,
    username,
    source: scope.source,
    runCommand,
    authHome: runtime.authHome(),
    network
  } satisfies WindowsJob;
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(path.join(path.dirname(file), '.electivus-'));
  try {
    const candidate = path.join(staging, 'capture.json');
    await writeFile(candidate, JSON.stringify(job), { mode: 0o600 });
    await rename(candidate, file);
  } finally {
    await rm(staging, { force: true, recursive: true });
  }

  try {
    if ((await readRunValue(scope.label)) !== undefined) {
      throw winError('The Windows Run value already exists. It was not changed.');
    }
    await registry('add', runKey, '/v', scope.label, '/t', 'REG_SZ', '/d', runCommand);
  } catch (error) {
    await rm(file, { force: true });
    throw error;
  }
  try {
    const launched = await launchWindowsWorker(runtime.node, worker, file, job);
    if (launched === 'unregistered') throw winError('The Windows Run value is no longer installed.');
  } catch {
    await removeService(service, file, job);
    throw winError('Could not start the Windows Custom Logs service. See the service log if it exists.');
  }
  return readStatus(service, job, (await registration(file, scope.label, job)).installed);
}
