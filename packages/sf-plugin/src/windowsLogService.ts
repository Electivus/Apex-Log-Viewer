import { isAscii } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

import type { ServiceAction, ServiceScope, WindowsService, WindowsServiceResult } from './customLogService.js';
import {
  askWorker,
  bind,
  endpoint,
  launchWindowsWorker,
  readWindowsJob,
  startupShortcutName,
  windowsProcessSystem,
  windowsRuntimeEnvironment,
  workerLog,
  type WindowsJob
} from './windowsLogProcess.js';
import { windowsShortcut } from './windowsShortcut.js';

const foreground = 'Use "sf electivus custom-log capture --follow -o <org> --source <source>" in the foreground.';
const winError = (message: string) => new Error(message + ' ' + foreground);

export const windowsServiceSystem = {
  dataHome: () => process.env.LOCALAPPDATA,
  workerPath: () => fileURLToPath(new URL('./windowsLogWorker.js', import.meta.url))
};

const shellFolders = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
const utf8Bom = Buffer.from([0xef, 0xbb, 0xbf]);

function absolutePath(value: string): boolean {
  return path.isAbsolute(value) && (path.sep !== '\\' || path.parse(value).root.length > 1);
}

function startupUnavailable(): never {
  throw winError('Cannot access the Windows user Startup folder.');
}

function parseStartupFolder(output: Buffer): string | undefined {
  const utf16 = output.includes(0);
  if (!utf16 && !isAscii(output) && !output.subarray(0, utf8Bom.length).equals(utf8Bom)) return undefined;
  const decoded = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(output);
  const rows = decoded.split(/\r?\n/).filter(Boolean);
  if (rows.length !== 2 || rows[0]?.toLowerCase() !== ('HKEY_CURRENT_USER\\' + shellFolders).toLowerCase()) {
    return undefined;
  }

  const match = /^[ \t]*Startup[ \t]+(REG_SZ|REG_EXPAND_SZ)[ \t]+(.+)$/i.exec(rows[1] ?? '');
  if (!match?.[2]) return undefined;
  let folder = match[2];
  if (match[1]?.toUpperCase() === 'REG_EXPAND_SZ') {
    folder = folder.replace(/%([^%]+)%/g, (token: string, name: string) => process.env[name.toUpperCase()] || token);
    if (/%[^%]+%/.test(folder)) return undefined;
  }
  if (
    !absolutePath(folder) ||
    /[<>:"|?*\x00-\x1f]/.test(folder.replace(/^[A-Z]:/i, '')) ||
    /[. ](?:[\\/]|$)/.test(folder)
  ) {
    return undefined;
  }
  return folder;
}

async function startupFolder(): Promise<string | undefined> {
  const root = process.env.SystemRoot;
  if (!root || !absolutePath(root)) return undefined;
  const exe = path.join(root, 'System32', 'reg.exe');
  // cross-spawn can fall back to a shell if it cannot resolve the executable.
  if (!(await stat(exe)).isFile()) return undefined;
  const child = windowsProcessSystem.spawn(exe, ['query', 'HKCU\\' + shellFolders, '/v', 'Startup'], {
    env: windowsRuntimeEnvironment(),
    timeout: 15_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const [output, [code]] = await Promise.all([buffer(child.stdout), once(child, 'close')]);
  if (code !== 0) return undefined;
  const folder = parseStartupFolder(output);
  return folder && (await stat(folder)).isDirectory() ? folder : undefined;
}

async function readStatus(service: WindowsService, job: WindowsJob | undefined): Promise<WindowsServiceResult> {
  const installed = await windowsProcessSystem.shortcutExists(service.startupPath).catch(startupUnavailable);
  const response = job && (await askWorker(job.id, 'status'));
  if (response !== undefined) {
    if (!/^[1-9]\d*$/.test(response)) throw new Error('Invalid status from the Custom Logs worker.');
    return { ...service, state: 'running', installed, pid: Number(response) };
  }
  if (!installed) return { ...service, state: 'absent', installed };
  return { ...service, state: job ? 'idle' : 'unloaded', installed };
}

async function removeService(service: WindowsService, file: string, job: WindowsJob | undefined) {
  await rm(service.startupPath, { force: true }).catch(startupUnavailable);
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
  const home = windowsServiceSystem.dataHome();
  if (!home || !absolutePath(home)) throw winError('Cannot locate Windows user data (LOCALAPPDATA).');
  const file = path.join(home, 'Electivus', 'CustomLogs', scope.label + '.json');

  const previous = await readWindowsJob(file);
  let startupPath = previous?.startupPath;
  if (!startupPath) {
    const folder = await startupFolder().catch(startupUnavailable);
    if (!folder) startupUnavailable();
    startupPath = path.join(folder, startupShortcutName(file));
  }
  const service = { ...scope, startupPath, logPath: workerLog(file) };

  if (action === 'stop') return removeService(service, file, previous);
  const current = await readStatus(service, previous);
  if (action === 'status' || current.state !== 'absent') return current;

  const { username, network } = await prepare();
  const job = {
    id: randomBytes(16).toString('hex'),
    projectRoot: scope.projectRoot,
    username,
    source: scope.source,
    startupPath,
    authHome: runtime.authHome(),
    network
  } satisfies WindowsJob;
  const worker = windowsServiceSystem.workerPath();
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(path.join(path.dirname(file), '.electivus-'));
  try {
    const candidate = path.join(staging, 'capture.json');
    await writeFile(candidate, JSON.stringify(job), { mode: 0o600 });
    await rename(candidate, file);
  } finally {
    await rm(staging, { force: true, recursive: true });
  }

  let installed = false;
  try {
    const link = windowsShortcut(runtime.node, [worker, 'login', file, job.id]);
    const pending = await mkdtemp(path.join(path.dirname(startupPath), '.electivus-'));
    try {
      const candidate = path.join(pending, 'capture.lnk');
      await writeFile(candidate, link);
      await rename(candidate, startupPath);
      installed = true;
    } finally {
      await rm(pending, { force: true, recursive: true });
    }
    const launched = await launchWindowsWorker(runtime.node, worker, file, job);
    if (launched === 'unregistered') throw new Error('The Startup shortcut is no longer installed.');
  } catch {
    if (installed) await removeService(service, file, job);
    else await rm(file, { force: true });
    throw winError('Could not install or start the Windows Custom Logs service. See the service log if it exists.');
  }
  return readStatus(service, job);
}
