import type { spawn } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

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
