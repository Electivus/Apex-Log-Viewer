import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { absolutePath, windowsProcessSystem, winError } from './windowsLogSystem.js';
import { readValue } from './windowsRegistry.js';

export function startupShortcutName(file: string): string {
  return 'Electivus Custom Logs - ' + path.basename(file, '.json').slice(-32) + '.lnk';
}

const shellFolders = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';

function startupUnavailable(): never {
  throw winError('Cannot access the Windows user Startup folder.');
}

function startupFolder(): string | undefined {
  const value = readValue(shellFolders, 'Startup');
  if (value?.type !== 'REG_SZ' && value?.type !== 'REG_EXPAND_SZ') return undefined;
  let folder = value.data;
  if (value.type === 'REG_EXPAND_SZ') {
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

async function findOrphan(file: string): Promise<string | undefined> {
  const folder = startupFolder();
  if (!folder) return undefined;
  const candidate = path.join(folder, startupShortcutName(file));
  return (await windowsProcessSystem.shortcutExists(candidate)) ? candidate : undefined;
}

export async function findShortcut(file: string, savedPath?: string): Promise<string | undefined> {
  if (!savedPath) return findOrphan(file).catch(() => undefined);
  return (await windowsProcessSystem.shortcutExists(savedPath).catch(startupUnavailable)) ? savedPath : undefined;
}

// MS-SHLLINK §§2.1-2.5: only StringData's COMMAND_LINE_ARGUMENTS identifies the job.
function shortcutArguments(link: Buffer): string | undefined {
  if (link.length < 80 || link.toString('hex', 0, 20) !== '4c0000000114020000000000c000000000000046') return;
  const flags = link.readUInt32LE(20);
  const hasArguments = 0x20;
  const isUnicode = 0x80;
  if (!(flags & hasArguments) || !(flags & isUnicode)) return;

  let offset = 76;
  if (flags & 1) {
    const size = link.readUInt16LE(offset);
    if (size < 2) return;
    offset += 2 + size;
    if (offset > link.length || link.readUInt16LE(offset - 2) !== 0) return;
  }
  if (flags & 2) {
    if (offset + 4 > link.length) return;
    const size = link.readUInt32LE(offset);
    if (size < 28) return;
    offset += size;
  }

  let args: string | undefined;
  for (const field of [0x04, 0x08, 0x10, hasArguments, 0x40]) {
    if (!(flags & field)) continue;
    if (offset + 2 > link.length) return;
    const end = offset + 2 + 2 * link.readUInt16LE(offset);
    if (end > link.length) return;
    if (field === hasArguments) args = link.toString('utf16le', offset + 2, end);
    offset = end;
  }

  while (offset + 4 <= link.length) {
    const size = link.readUInt32LE(offset);
    if (size < 4 && offset + 4 === link.length) return args;
    if (size < 8) return;
    offset += size;
  }
}

async function sameJobFile(file: string, target: string) {
  if (file === target) return true;
  if (file.toLowerCase() !== target.toLowerCase()) return false;
  const [current, saved] = await Promise.all([stat(file, { bigint: true }), stat(target, { bigint: true })]);
  return current.ino !== 0n && current.ino === saved.ino && current.dev === saved.dev;
}

export async function removeShortcut(startupPath: string, file: string, id?: string) {
  const link = await readFile(startupPath).catch(startupUnavailable);
  const args = shortcutArguments(link);
  const login = /^"[^"\0\r\n]+[\\/]windowsLogWorker\.js" "login" "([^"\0\r\n]+)" "([a-f0-9]{32})"$/;
  const [, target, token] = login.exec(args ?? '') ?? [];
  if (!target || (id && token !== id) || !(await sameJobFile(file, target).catch(() => false))) {
    throw winError('The Startup shortcut does not belong to this service. It was not removed.');
  }
  await rm(startupPath, { force: true }).catch(startupUnavailable);
}
