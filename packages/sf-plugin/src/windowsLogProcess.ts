import { open, readFile } from 'node:fs/promises';
import { createConnection, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  absolutePath,
  hasCode,
  windowsProcessSystem,
  windowsRuntimeEnvironment,
  winError
} from './windowsLogSystem.js';
import { readRunValue } from './windowsRegistry.js';
import { startupShortcutName } from './windowsShortcut.js';

const controlTimeout = 30_000;
const requestBytes = { status: Buffer.from('?'), stop: Buffer.from('!') };

type LoginRegistration = { startupPath: string } | { runCommand: string };

export type WindowsJob = LoginRegistration & {
  id: string;
  projectRoot: string;
  username: string;
  source: string;
  authHome: string;
  network: Record<string, string>;
};

export function windowsJobFile(home: string | undefined, key: string): string {
  if (!home || !absolutePath(home)) throw winError('Cannot locate Windows user data (LOCALAPPDATA).');
  return path.join(home, 'Electivus', 'CustomLogs', 'com.electivus.custom-logs.' + key + '.json');
}

export function endpoint(id: string): string {
  const name = 'alv-' + id;
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : path.join(tmpdir(), name);
}

export function workerLog(file: string): string {
  return path.join(path.dirname(file), path.basename(file, '.json') + '.log');
}

export async function readWindowsJob(file: string): Promise<WindowsJob | undefined> {
  let job: unknown;
  try {
    job = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  }
  if (
    !job ||
    typeof job !== 'object' ||
    !('id' in job && typeof job.id === 'string' && /^[a-f0-9]{32}$/.test(job.id)) ||
    !('projectRoot' in job && typeof job.projectRoot === 'string' && path.isAbsolute(job.projectRoot)) ||
    !('username' in job && typeof job.username === 'string') ||
    !('source' in job && typeof job.source === 'string') ||
    !('authHome' in job && typeof job.authHome === 'string' && path.isAbsolute(job.authHome)) ||
    !('network' in job && job.network && typeof job.network === 'object')
  ) {
    throw new Error('The Windows Custom Logs service definition is invalid.');
  }

  let registration: LoginRegistration;
  if (
    'startupPath' in job &&
    !('runCommand' in job) &&
    typeof job.startupPath === 'string' &&
    path.isAbsolute(job.startupPath) &&
    path.basename(job.startupPath) === startupShortcutName(file)
  ) {
    registration = { startupPath: job.startupPath };
  } else if (
    'runCommand' in job &&
    !('startupPath' in job) &&
    typeof job.runCommand === 'string' &&
    job.runCommand.endsWith(` login ${path.basename(file, '.json').slice(-32)} ${job.id}`)
  ) {
    registration = { runCommand: job.runCommand };
  } else {
    throw new Error('The Windows Custom Logs login registration is invalid.');
  }

  const network: Record<string, string> = {};
  for (const [name, value] of Object.entries(job.network)) {
    if (
      /^(HTTP_PROXY|HTTPS_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA)$/i.test(name) &&
      typeof value === 'string'
    ) {
      network[name.toUpperCase()] = value;
    }
  }
  return {
    id: job.id,
    projectRoot: job.projectRoot,
    username: job.username,
    source: job.source,
    ...registration,
    authHome: job.authHome,
    network
  };
}

export function bind(server: Server, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ path: address, exclusive: true }, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

export function askWorker(id: string, request: keyof typeof requestBytes): Promise<string | undefined> {
  return sendRequest(id, request, AbortSignal.timeout(controlTimeout), request === 'status');
}

function sendRequest(
  id: string,
  request: keyof typeof requestBytes,
  signal: AbortSignal,
  canRecheck: boolean
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: endpoint(id), signal });
    let response = '';
    let connected = false;
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      connected = true;
      socket.write(requestBytes[request]);
    });
    socket.on('data', (data: string) => {
      response += data;
      if (response.length > 32) socket.destroy(new Error('Invalid response from the Custom Logs worker.'));
    });
    // A worker that exits with a request pending resets the connection or just ends it.
    socket.once('end', () => {
      resolve(canRecheck && response === '' ? sendRequest(id, request, signal, false) : response);
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      if (!connected && (error.code === 'ENOENT' || (process.platform !== 'win32' && error.code === 'ECONNREFUSED'))) {
        resolve(undefined);
      } else if (canRecheck && socket.bytesRead === 0 && (error.code === 'ECONNRESET' || error.code === 'EPIPE')) {
        resolve(sendRequest(id, request, signal, false));
      } else {
        reject(new Error('Could not contact the Custom Logs worker. Check service status and try again.'));
      }
    });
  });
}

type LaunchResult = 'ready' | 'already-running' | 'unregistered';

export async function launchWindowsWorker(
  node: string,
  entry: string,
  file: string,
  job: WindowsJob
): Promise<LaunchResult> {
  const log = await open(workerLog(file), 'a', 0o600);
  try {
    const child = windowsProcessSystem.spawn(node, [entry, 'run', file, job.id], {
      detached: true,
      windowsHide: true,
      cwd: path.dirname(file),
      env: { ...windowsRuntimeEnvironment(), ...job.network, USERPROFILE: job.authHome, HOME: job.authHome },
      stdio: ['ignore', 'ignore', log.fd, 'ipc']
    });
    const signal = AbortSignal.timeout(controlTimeout);
    try {
      return await new Promise<LaunchResult>((resolve, reject) => {
        const failed = () => reject(new Error('The Custom Logs worker did not start. See logPath for details.'));
        signal.addEventListener('abort', failed, { once: true });
        child.once('exit', failed);
        child.once('disconnect', failed);
        child.once('error', failed);
        child.once('message', (message: unknown) => {
          if (message === 'ready' || message === 'already-running' || message === 'unregistered') resolve(message);
          else failed();
        });
      });
    } finally {
      if (child.connected) child.disconnect();
      child.unref();
    }
  } finally {
    await log.close();
  }
}

export async function runWindowsWorker(
  file: string,
  id: string,
  capture: (job: WindowsJob, signal: AbortSignal) => Promise<void>,
  report: (result: LaunchResult) => void
): Promise<void> {
  const controller = new AbortController();
  let finish: () => void = () => {};
  const stopped = new Promise<void>(resolve => (finish = resolve));
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(controlTimeout, () => socket.destroy());
    socket.once('data', (data: Buffer) => {
      if (data.equals(requestBytes.status)) socket.end(String(process.pid));
      else if (data.equals(requestBytes.stop)) {
        socket.setTimeout(0);
        controller.abort();
        void stopped.then(() => socket.end('stopped'));
      } else socket.destroy();
    });
  });
  try {
    await bind(server, endpoint(id));
  } catch (error) {
    if (!hasCode(error, 'EADDRINUSE')) throw error;
    report('already-running');
    return;
  }

  try {
    const job = await readWindowsJob(file);
    if (
      job?.id !== id ||
      !('startupPath' in job
        ? await windowsProcessSystem.shortcutExists(job.startupPath)
        : readRunValue(path.basename(file, '.json')) === job.runCommand) ||
      (await readWindowsJob(file))?.id !== id
    ) {
      report('unregistered');
      return;
    }
    report('ready');
    if (!controller.signal.aborted) await capture(job, controller.signal);
  } finally {
    const closed = server[Symbol.asyncDispose]();
    finish();
    await closed;
  }
}
