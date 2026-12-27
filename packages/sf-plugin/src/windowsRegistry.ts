import { createRequire } from 'node:module';

import { winError } from './windowsLogSystem.js';

type NativeRegistry = Pick<
  typeof import('native-reg'),
  | 'Access'
  | 'HKCU'
  | 'ValueType'
  | 'closeKey'
  | 'createKey'
  | 'deleteValue'
  | 'openKey'
  | 'parseString'
  | 'queryValueRaw'
  | 'setValueSZ'
>;
type Key = NonNullable<ReturnType<NativeRegistry['openKey']>>;
type RegistryValue =
  { type: 'REG_SZ' | 'REG_EXPAND_SZ'; data: string } | { type: 'REG_DWORD'; data: number } | { type: 'other' };

const require = createRequire(import.meta.url);
export const windowsRegistrySystem = {
  // Loads an unsigned binary on Windows, which a policy can block. Call it only when a command needs the registry.
  load: (): NativeRegistry => require('native-reg')
};

const accessDenied = 5;
const currentVersion = 'Software\\Microsoft\\Windows\\CurrentVersion';
const runKey = currentVersion + '\\Run';

function reason(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim();
  return error instanceof Error && 'errno' in error ? `${message} (Windows error ${error.errno})` : message;
}

function withKey<T>(
  action: 'read' | 'write' | 'delete',
  key: string,
  open: (native: NativeRegistry) => Key | null,
  use: (native: NativeRegistry, handle: Key) => T
): T | undefined {
  let native: NativeRegistry;
  try {
    native = windowsRegistrySystem.load();
  } catch (error) {
    throw winError(
      `Cannot load the native-reg module, which the plugin needs to use the Windows registry. Security software or policy can block it. ${reason(error)}`
    );
  }
  try {
    const handle = open(native);
    if (handle === null) return undefined;
    try {
      return use(native, handle);
    } finally {
      native.closeKey(handle);
    }
  } catch (error) {
    const target = `Cannot ${action} a value in the Windows registry key HKCU\\${key}.`;
    const denied = error instanceof Error && 'errno' in error && error.errno === accessDenied;
    throw winError(`${target} ${denied ? 'Access was denied. Check your permissions.' : reason(error)}`);
  }
}

/** Returns undefined when the value or its key does not exist. `key` is under the current user's hive. */
export function readValue(key: string, name: string): RegistryValue | undefined {
  return withKey(
    'read',
    key,
    native => native.openKey(native.HKCU, key, native.Access.QUERY_VALUE),
    (native, handle) => {
      const value = native.queryValueRaw(handle, name);
      switch (value?.type) {
        case undefined:
          return undefined;
        case native.ValueType.SZ:
          return { type: 'REG_SZ', data: native.parseString(value) };
        case native.ValueType.EXPAND_SZ:
          return { type: 'REG_EXPAND_SZ', data: native.parseString(value) };
        case native.ValueType.DWORD:
          return { type: 'REG_DWORD', data: value.readUInt32LE() };
        default:
          return { type: 'other' };
      }
    }
  );
}

/** Creates the key if it is missing and replaces an existing value. */
export function writeString(key: string, name: string, data: string): void {
  withKey(
    'write',
    key,
    native => native.createKey(native.HKCU, key, native.Access.SET_VALUE),
    (native, handle) => native.setValueSZ(handle, name, data)
  );
}

export function deleteValue(key: string, name: string): void {
  withKey(
    'delete',
    key,
    native => native.openKey(native.HKCU, key, native.Access.SET_VALUE),
    (native, handle) => native.deleteValue(handle, name)
  );
}

export function checkRunPolicy(): void {
  const policy = readValue(currentVersion + '\\Policies\\Explorer', 'DisableCurrentUserRun');
  if (!policy) return;
  if (policy.type !== 'REG_DWORD') throw winError('Cannot verify Windows startup policy DisableCurrentUserRun.');
  if (policy.data !== 0) throw winError('Windows policy DisableCurrentUserRun blocks login capture.');
}

export function runValuePath(label: string): string {
  return `HKCU\\${runKey}\\${label}`;
}

export function readRunValue(label: string): string | undefined {
  const value = readValue(runKey, label);
  if (!value) return undefined;
  if (value.type !== 'REG_SZ') {
    throw winError('Cannot verify the Windows Run value for this service. Its type is not REG_SZ.');
  }
  return value.data;
}

export function addRunValue(label: string, command: string): void {
  // The registry API replaces values silently. Nothing can go between this check and the write.
  if (readRunValue(label) !== undefined) {
    throw winError('The Windows Run value already exists. It was not changed.');
  }
  writeString(runKey, label, command);
}

export function deleteRunValue(label: string): void {
  deleteValue(runKey, label);
}
