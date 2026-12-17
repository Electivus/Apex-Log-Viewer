import type { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';

const crossSpawn: typeof spawn = createRequire(import.meta.url)('cross-spawn');
export const windowsProcessSystem = {
  spawn: crossSpawn,
  async shortcutExists(file: string): Promise<boolean> {
    try {
      if (!(await lstat(file)).isFile()) throw winError('The Startup shortcut is not a regular file.');
      return true;
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return false;
      throw error;
    }
  }
};

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

export function windowsRuntimeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
    env[name] = process.env[name];
  }
  return env;
}

export function winError(message: string): Error {
  return new Error(
    message + ' Use "sf electivus custom-log capture --follow -o <org> --source <source>" in the foreground.'
  );
}

export function absolutePath(value: string): boolean {
  return path.isAbsolute(value) && (path.sep !== '\\' || path.parse(value).root.length > 1);
}

const currentVersion = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion';
export const runKey = currentVersion + '\\Run';

async function runReg(action: 'query' | 'add' | 'delete', key: string, args: string[]) {
  const root = process.env.SystemRoot;
  if (!root || !absolutePath(root)) throw winError('Cannot locate the Windows system directory.');
  const exe = path.join(root, 'System32', 'reg.exe');
  // cross-spawn can fall back to a shell if it cannot resolve the executable.
  if (!(await stat(exe)).isFile()) throw winError('Cannot locate reg.exe.');
  const child = windowsProcessSystem.spawn(exe, [action, key, ...args], {
    env: windowsRuntimeEnvironment(),
    timeout: 15_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const [output, [code]] = await Promise.all([buffer(child.stdout), once(child, 'close')]);
  return { output, code };
}

function registryError(action: string, key: string): Error {
  return winError(
    'Cannot ' + action + ' the Windows registry entry under ' + key + '. Check permissions and startup policy.'
  );
}

export async function registry(action: 'query' | 'add' | 'delete', key: string, ...args: string[]): Promise<Buffer> {
  const result = await runReg(action, key, args).catch(() => {
    throw registryError(action, key);
  });
  if (result.code !== 0) throw registryError(action, key);
  return result.output;
}

function rowsFor(key: string, output: Buffer) {
  const text = output.toString(output.includes(0) ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
  const rows = text.split(/\r?\n/).filter(row => row.trim());
  const expected = key.replace('HKCU', 'HKEY_CURRENT_USER').toLowerCase();
  const keyName = (row: string) => row.trim().toLowerCase();
  if (rows[0] && keyName(rows[0]) === expected) return rows.slice(1);
  // Without values, reg query can print just the subkeys or nothing at all.
  if (rows.every(row => keyName(row).startsWith(expected + '\\'))) return rows;
  throw winError('Cannot verify the Windows registry response for ' + key + '.');
}

function named(label: string) {
  return (row: string) => row.trimStart().split(/[ \t]/, 1)[0]?.toLowerCase() === label.toLowerCase();
}

function query(key: string, ...args: string[]) {
  return runReg('query', key, args).catch(() => {
    throw registryError('query', key);
  });
}

// reg.exe uses exit 1 for both access denied and a missing value or key.
// Confirm absence in the nearest readable parent, never from localized stderr.
async function listKey(key: string): Promise<string[] | undefined> {
  const result = await query(key);
  if (result.code === 0) return rowsFor(key, result.output);
  if (result.code === 1 && key.startsWith(currentVersion + '\\')) {
    const parent = await listKey(key.slice(0, key.lastIndexOf('\\')));
    const fullKey = key.replace('HKCU', 'HKEY_CURRENT_USER').toLowerCase();
    if (!parent?.some(row => row.trim().toLowerCase() === fullKey)) return undefined;
  }
  throw registryError('query', key);
}

async function valueRow(key: string, label: string): Promise<string | undefined> {
  const matches = named(label);
  const result = await query(key, '/v', label);
  if (result.code === 1 && !(await listKey(key))?.some(matches)) return undefined;
  if (result.code !== 0) throw registryError('query', key);
  const rows = rowsFor(key, result.output);
  if (rows.length !== 1 || !matches(rows[0] ?? '')) throw registryError('query', key);
  return rows[0];
}

export async function checkRunPolicy() {
  const row = await valueRow(currentVersion + '\\Policies\\Explorer', 'DisableCurrentUserRun');
  if (!row) return;
  const flag = /^[ \t]*\S+[ \t]+REG_DWORD[ \t]+(0x[\da-f]+|\d+)$/i.exec(row)?.[1];
  if (!flag) throw winError('Cannot verify Windows startup policy DisableCurrentUserRun.');
  if (Number(flag) !== 0) throw winError('Windows policy DisableCurrentUserRun blocks login capture.');
}

export async function readRunValue(label: string, expected?: string): Promise<string | undefined> {
  const row = await valueRow(runKey, label);
  if (!row) return undefined;
  const value = /^[ \t]*\S+[ \t]+REG_SZ[ \t]+(.+)$/.exec(row)?.[1];
  if (!value) throw winError('Cannot verify the Windows Run value for this service.');
  if (expected && value !== expected && /[^\x00-\x7f]/.test(expected)) {
    // reg.exe can replace Unicode characters in redirected output. Ask it to compare the original data.
    const exact = await registry('query', runKey, '/f', expected, '/d', '/e', '/c', '/t', 'REG_SZ');
    if (rowsFor(runKey, exact).some(named(label))) return expected;
  }
  return value;
}
