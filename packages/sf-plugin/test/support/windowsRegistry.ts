import type { windowsRegistrySystem } from '../../src/windowsRegistry.ts';

type NativeRegistry = ReturnType<typeof windowsRegistrySystem.load>;
type Entry = { type: number; data: string };
type Values = Map<string, Entry>;

const currentVersion = 'Software\\Microsoft\\Windows\\CurrentVersion';
export const runKey = currentVersion + '\\Run';
export const policyKey = currentVersion + '\\Policies\\Explorer';
export const shellFolders = currentVersion + '\\Explorer\\User Shell Folders';

// Values from winreg.h and winnt.h. The suite must not load the Windows binary to get them.
const HKCU: number = 0x80000001;
const Access = { QUERY_VALUE: 1, SET_VALUE: 2 } as NativeRegistry['Access'];
const ValueType = { SZ: 1, EXPAND_SZ: 2, BINARY: 3, DWORD: 4 } as NativeRegistry['ValueType'];

const utf16 = (value: string) => Buffer.from(value + '\0', 'utf16le').toString('base64');
export const text = (value: string): Entry => ({ type: 1, data: utf16(value) });
export const expandable = (value: string): Entry => ({ type: 2, data: utf16(value) });
export const binary = (): Entry => ({ type: 3, data: 'AA==' });
export const dword = (value: number): Entry => ({ type: 4, data: Buffer.from([value, 0, 0, 0]).toString('base64') });

function win32Error(errno: number, message: string): Error {
  return Object.assign(new Error(message), { name: 'Win32Error', errno });
}

/** Stands in for the current user's registry hive at the native module's boundary. */
export class MemoryRegistry {
  public readonly keys = new Map<string, Values>();
  public readonly denied = new Set<`${'read' | 'write'} ${string}`>();
  public readonly openHandles = new Map<number, Values>();
  private lastHandle = 0;

  public static parse(json: string): MemoryRegistry {
    const registry = new MemoryRegistry();
    const saved: [string, [string, Entry][]][] = JSON.parse(json);
    for (const [key, values] of saved) registry.keys.set(key, new Map(values));
    return registry;
  }

  public toString(): string {
    return JSON.stringify([...this.keys].map(([key, values]) => [key, [...values]]));
  }

  public get run(): Values {
    return this.keys.get(runKey) ?? new Map();
  }

  public command(label: string): string | undefined {
    const entry = this.run.get(label);
    return entry && Buffer.from(entry.data, 'base64').toString('utf16le').slice(0, -1);
  }

  public native(changed = () => {}): NativeRegistry {
    const open = (key: string, access: number, values = this.keys.get(key)) => {
      if (this.denied.has(`${access === Access.QUERY_VALUE ? 'read' : 'write'} ${key}`)) {
        throw win32Error(5, 'Zugriff verweigert');
      }
      if (!values) return null;
      this.openHandles.set(++this.lastHandle, values);
      return this.lastHandle;
    };
    const valuesOf = (handle: number) => {
      const values = this.openHandles.get(handle);
      if (!values) throw win32Error(6, 'The handle is invalid.');
      return values;
    };
    return {
      HKCU,
      Access,
      ValueType,
      openKey: (_hive, key, access) => open(key, access),
      createKey: (_hive, key, access) => {
        const values = this.keys.get(key) ?? new Map<string, Entry>();
        const handle = open(key, access, values) ?? 0;
        this.keys.set(key, values);
        return handle;
      },
      closeKey: handle => {
        this.openHandles.delete(handle ?? 0);
        changed();
      },
      queryValueRaw: (handle, name) => {
        const entry = valuesOf(handle).get(name ?? '');
        return entry ? Object.assign(Buffer.from(entry.data, 'base64'), { type: entry.type }) : null;
      },
      parseString: value => value.toString('utf16le').replace(/\0$/, ''),
      setValueSZ: (handle, name, value) => void valuesOf(handle).set(name ?? '', text(value)),
      deleteValue: (handle, name) => valuesOf(handle).delete(name ?? '')
    };
  }
}
