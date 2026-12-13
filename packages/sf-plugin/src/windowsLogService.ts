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
  startupShortcutName,
  windowsProcessSystem,
  windowsRuntimeEnvironment,
  workerLog,
  type WindowsJob
} from './windowsLogProcess.js';

const foreground = 'Use "sf electivus custom-log capture --follow -o <org> --source <source>" in the foreground.';
const winError = (message: string) => new Error(message + ' ' + foreground);

const startupFolder =
  "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Console]::Write([Environment]::GetFolderPath('Startup'))";

const makeShortcut = [
  "$ErrorActionPreference = 'Stop'",
  '$shell = New-Object -ComObject WScript.Shell',
  '$link = $shell.CreateShortcut($env:ALV_LINK)',
  '$link.TargetPath = $env:ALV_NODE',
  '$link.Arguments = $env:ALV_ARGUMENTS',
  '$link.WorkingDirectory = $env:ALV_WORKDIR',
  "$link.Description = 'Electivus Custom Logs capture'",
  '$link.WindowStyle = 7',
  '$link.Save()'
].join('; ');

export const windowsServiceSystem = {
  dataHome: () => process.env.LOCALAPPDATA,
  workerPath: () => fileURLToPath(new URL('./windowsLogWorker.js', import.meta.url)),
  async powershell(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
    const root = process.env.SystemRoot;
    if (!root || !path.isAbsolute(root)) throw winError('Cannot locate Windows PowerShell.');
    const exe = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return new Promise((resolve, reject) => {
      const child = windowsProcessSystem.spawn(exe, args, {
        env,
        timeout: 15_000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      let text = '';
      const failed = () => reject(winError('Windows could not access the Startup folder or create its shortcut.'));
      child.stdout.setEncoding('utf8').on('data', (data: string) => (text += data));
      child.once('error', failed);
      child.once('close', code => (code === 0 ? resolve(text) : failed()));
    });
  }
};

function powershell(script: string, data: NodeJS.ProcessEnv = {}): Promise<string> {
  return windowsServiceSystem.powershell(['-NoProfile', '-NonInteractive', '-Command', script], {
    ...windowsRuntimeEnvironment(),
    ...data
  });
}

function quoteWindowsArgument(arg: string): string {
  return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"';
}

async function installShortcut(startupPath: string, node: string, args: string[]) {
  const staging = await mkdtemp(path.join(path.dirname(startupPath), '.electivus-'));
  try {
    const candidate = path.join(staging, 'capture.lnk');
    await powershell(makeShortcut, {
      ALV_LINK: candidate,
      ALV_NODE: node,
      ALV_ARGUMENTS: args.map(quoteWindowsArgument).join(' '),
      ALV_WORKDIR: path.dirname(node)
    });
    await rename(candidate, startupPath);
  } finally {
    await rm(staging, { force: true, recursive: true });
  }
}

async function readStatus(service: WindowsService, job: WindowsJob | undefined): Promise<WindowsServiceResult> {
  const installed = await windowsProcessSystem.shortcutExists(service.startupPath);
  const response = job && (await askWorker(job.id, 'status'));
  if (response !== undefined) {
    if (!/^[1-9]\d*$/.test(response)) throw new Error('Invalid status from the Custom Logs worker.');
    return { ...service, state: 'running', installed, pid: Number(response) };
  }
  if (!installed) return { ...service, state: 'absent', installed };
  return { ...service, state: job ? 'idle' : 'unloaded', installed };
}

async function removeService(service: WindowsService, file: string, job: WindowsJob | undefined) {
  await rm(service.startupPath, { force: true });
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
  if (!home || !path.isAbsolute(home)) throw winError('Cannot locate Windows user data (LOCALAPPDATA).');
  const file = path.join(home, 'Electivus', 'CustomLogs', scope.label + '.json');

  const previous = await readWindowsJob(file);
  let startupPath = previous?.startupPath;
  if (!startupPath) {
    const folder = await powershell(startupFolder);
    if (!path.isAbsolute(folder)) throw winError('Cannot locate the Windows user Startup folder.');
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

  try {
    await installShortcut(startupPath, runtime.node, [worker, 'login', file, job.id]);
    const launched = await launchWindowsWorker(runtime.node, worker, file, job);
    if (launched === 'unregistered') throw new Error('The Startup shortcut is no longer installed.');
  } catch {
    await removeService(service, file, job);
    throw winError('Could not install or start the Windows Custom Logs service. See the service log if it exists.');
  }
  return readStatus(service, job);
}
