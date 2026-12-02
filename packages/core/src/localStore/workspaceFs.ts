import { promises as fs } from 'node:fs';
import path from 'node:path';

// The filesystem primitives every `apexlogs/` writer in core shares: the symlink guard, the atomic
// writer and the owner directory format. Internal to core: only logLifecycle.ts imports it
// (customLogsBoundary.test.ts).

let gitignoreUpdateQueue: Promise<void> = Promise.resolve();

/** Amends `<root>/.gitignore` only when it already exists. */
export async function ensureWorkspaceLogIgnore(workspaceRoot: string): Promise<void> {
  const update = async (): Promise<void> => {
    const gitignorePath = path.join(workspaceRoot, '.gitignore');
    const stat = await fs.lstat(gitignorePath).catch(() => undefined);
    if (!stat?.isFile() || stat.isSymbolicLink()) return;
    const content = await fs.readFile(gitignorePath, 'utf8');
    const hasEntry = content
      .split(/\r?\n/)
      .map(line => line.trim())
      .some(line => line === 'apexlogs' || line === 'apexlogs/' || line === '/apexlogs' || line === '/apexlogs/');
    if (hasEntry) return;
    const separator = content.length === 0 || content.endsWith('\n') ? '' : '\n';
    await fs.appendFile(gitignorePath, `${separator}apexlogs/\n`, 'utf8');
  };
  const current = gitignoreUpdateQueue.then(update, update);
  gitignoreUpdateQueue = current.catch(() => undefined);
  await current.catch(() => undefined);
}

export async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

export async function isRealDirectory(directoryPath: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(directoryPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Refuses symlinks, non-directories and paths that escape `workspaceRoot`, one segment at a time. */
export async function ensureRealDirectoryPath(
  workspaceRoot: string,
  directoryPath: string,
  createMissing: boolean,
  treatNonDirectoryAsMissing = false
): Promise<boolean> {
  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedDirectory = path.resolve(directoryPath);
  const relative = path.relative(resolvedRoot, resolvedDirectory);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Apex log directory escapes the workspace root: ${resolvedDirectory}`);
  }

  const segments = relative ? relative.split(path.sep).filter(Boolean) : [];
  const inspectDirectory = async (current: string, mayCreate: boolean): Promise<boolean> => {
    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        if (!mayCreate) return false;
        try {
          await fs.mkdir(current);
        } catch (mkdirError) {
          if ((mkdirError as NodeJS.ErrnoException).code !== 'EEXIST') throw mkdirError;
        }
        stat = await fs.lstat(current);
      } else {
        throw error;
      }
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Apex log directory must be a real directory: ${current}`);
    }
    if (!stat.isDirectory()) {
      if (treatNonDirectoryAsMissing) return false;
      throw new Error(`Apex log directory must be a real directory: ${current}`);
    }
    return true;
  };

  if (!(await inspectDirectory(resolvedRoot, false))) {
    throw new Error(`Apex log workspace root does not exist: ${resolvedRoot}`);
  }
  let current = resolvedRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (!(await inspectDirectory(current, createMissing))) return false;
  }
  return true;
}

export async function ensureRegularFileOrAbsent(filePath: string): Promise<void> {
  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`Apex log state path must be a regular file: ${filePath}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function regularFileExists(filePath: string): Promise<boolean> {
  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`Apex log state path must be a regular file: ${filePath}`);
  }
  return true;
}

export function safeUsername(value: string | undefined): string {
  const encoded = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.@-]+/g, '_');
  return encoded && encoded !== '.' && encoded !== '..' ? encoded : 'default';
}

/** `<root>/apexlogs/orgs/<safeUsername>`: the org directory the Apex log lifecycle keys by. */
export function orgDirectory(workspaceRoot: string, username: string): string {
  return path.join(workspaceRoot, 'apexlogs', 'orgs', safeUsername(username));
}

const WIN32_IGNORED_DIRECTORY_SYNC_CODES: ReadonlySet<string> = new Set(['EPERM', 'EISDIR', 'EINVAL', 'ENOTSUP']);

/**
 * Whether a failed directory fsync may be ignored. Only on win32, where opening or flushing a directory
 * handle may be refused with EPERM, EISDIR, EINVAL or ENOTSUP. Every other platform and code is a failure.
 */
export function isIgnorableDirectorySyncError(error: unknown, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32' || !(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code !== undefined && WIN32_IGNORED_DIRECTORY_SYNC_CODES.has(code);
}

/** fsync of a directory, so a file created or renamed in it survives an OS crash. */
export async function syncDirectory(
  directoryPath: string,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  try {
    const directory = await fs.open(directoryPath, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    if (!isIgnorableDirectorySyncError(error, platform)) throw error;
  }
}

const WIN32_BUSY_RENAME_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** How long a replacing rename waits before each retry on win32: about 1.6 s in all. */
export const WIN32_RENAME_RETRY_DELAYS_MS: readonly number[] = [5, 10, 20, 40, 80, 160, 320, 480, 480];

/**
 * `rename` that replaces `to`. On win32 the replace is refused with EPERM, EACCES or EBUSY while another
 * handle has `to` open: a reader of the same file in this or another process (the panel, the CLI),
 * an indexer or an antivirus scan. Those handles close within milliseconds, so the
 * rename is retried after each delay of `delaysMs`, then the last error is thrown. Every other platform
 * and code throws at once.
 */
export async function renameReplacing(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  delaysMs: readonly number[] = WIN32_RENAME_RETRY_DELAYS_MS
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const delay = delaysMs[attempt];
      const busy = platform === 'win32' && code !== undefined && WIN32_BUSY_RENAME_CODES.has(code);
      if (!busy || delay === undefined) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
}

export type WriteFileAtomicOptions = Readonly<{
  /**
   * Make the write survive an OS crash: the temporary file is `datasync`ed before it is renamed or
   * linked into place, and the directory is fsynced afterwards so the new name is on disk too
   * (`syncDirectory`: best effort on win32 only). The Apex log lifecycle does not pass it.
   */
  syncDirectory?: boolean;
}>;

/**
 * Temp file in the same directory, then `rename` (replace, retried on win32 while a reader holds the
 * file: `renameReplacing`) or `link` (create-if-absent). Returns false when `keepExisting` is set and a
 * regular file already exists.
 */
export async function writeFileAtomic(
  filePath: string,
  contents: string,
  keepExisting: boolean,
  options?: WriteFileAtomicOptions
): Promise<boolean> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    const temporary = await fs.open(temporaryPath, 'w');
    try {
      await temporary.writeFile(contents, 'utf8');
      if (options?.syncDirectory) await temporary.datasync();
    } finally {
      await temporary.close();
    }
    if (keepExisting) {
      try {
        await fs.link(temporaryPath, filePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST' && (await isRegularFile(filePath))) return false;
        throw error;
      }
    } else {
      await renameReplacing(temporaryPath, filePath);
    }
    if (options?.syncDirectory) await syncDirectory(path.dirname(filePath));
    return true;
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

export async function writeJsonAtomic(
  filePath: string,
  value: unknown,
  options?: WriteFileAtomicOptions
): Promise<void> {
  await writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`, false, options);
}
