import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  isIgnorableDirectorySyncError,
  orgDirectory,
  renameReplacing,
  safeUsername,
  syncDirectory,
  writeFileAtomic,
  writeJsonAtomic
} from '../src/localStore/workspaceFs.ts';

const fsp = fs.promises;

type FileHandle = Awaited<ReturnType<typeof fsp.open>>;

async function withWorkspace(run: (root: string) => Promise<void>): Promise<void> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'alv-workspace-fs-'));
  try {
    await run(root);
  } finally {
    // Windows keeps a just-deleted file's name until every handle on it closes (an antivirus scan of a fresh
    // lease file, for one), and removing its directory meanwhile fails with ENOTEMPTY or EBUSY; rm retries those.
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

/**
 * Records every open, rename, link and FileHandle flush as `<op> <basename>`, in call order, so a
 * test can assert when bytes and names reach the disk. Temporary files are labelled `tmp`.
 */
function recordDiskCalls(t: TestContext): { calls: string[]; handles: Map<string, FileHandle> } {
  const calls: string[] = [];
  const handles = new Map<string, FileHandle>();
  const label = (file: fs.PathLike): string => {
    const name = path.basename(String(file));
    return name.endsWith('.tmp') ? 'tmp' : name;
  };
  const originalOpen = fsp.open;
  t.mock.method(fsp, 'open', async (file: fs.PathLike, flags?: string | number, mode?: fs.Mode) => {
    const handle = await originalOpen.call(fsp, file, flags, mode);
    const name = label(file);
    calls.push(`open ${name} ${String(flags ?? 'r')}`);
    handles.set(name, handle);
    for (const op of ['appendFile', 'datasync', 'sync', 'close'] as const) {
      const original = handle[op] as (...args: unknown[]) => Promise<unknown>;
      Object.defineProperty(handle, op, {
        configurable: true,
        value: (...args: unknown[]) => {
          calls.push(`${op} ${name}`);
          return original.apply(handle, args);
        }
      });
    }
    return handle;
  });
  for (const op of ['rename', 'link'] as const) {
    const original = fsp[op];
    t.mock.method(fsp, op, (from: fs.PathLike, to: fs.PathLike) => {
      calls.push(`${op} ${label(to)}`);
      return original.call(fsp, from, to);
    });
  }
  return { calls, handles };
}

/** Makes the next `failures.length` renames fail with those codes, then lets renames through; returns the call count. */
function failRenames(t: TestContext, failures: readonly string[]): { calls: () => number } {
  let calls = 0;
  const originalRename = fsp.rename;
  t.mock.method(fsp, 'rename', async (from: fs.PathLike, to: fs.PathLike) => {
    const code = failures[calls];
    calls += 1;
    if (code !== undefined) throw Object.assign(new Error(`${code}: rename`), { code });
    return originalRename.call(fsp, from, to);
  });
  return { calls: () => calls };
}

test('renameReplacing retries a busy replace on win32 until it goes through', async t => {
  await withWorkspace(async root => {
    const target = path.join(root, 'checkpoint.json');
    await fsp.writeFile(target, 'old\n');
    await fsp.writeFile(`${target}.tmp`, 'new\n');
    const renames = failRenames(t, ['EPERM', 'EACCES', 'EBUSY']);

    await renameReplacing(`${target}.tmp`, target, 'win32', [1, 1, 1, 1]);

    assert.equal(renames.calls(), 4);
    assert.equal(await fsp.readFile(target, 'utf8'), 'new\n');
  });
});

test('renameReplacing throws at once on other platforms and codes, and after the last retry on win32', async t => {
  await withWorkspace(async root => {
    const target = path.join(root, 'checkpoint.json');
    await fsp.writeFile(`${target}.tmp`, 'new\n');

    const linux = failRenames(t, ['EPERM']);
    await assert.rejects(renameReplacing(`${target}.tmp`, target, 'linux', [1]), { code: 'EPERM' });
    assert.equal(linux.calls(), 1, 'linux does not retry');
    t.mock.restoreAll();

    const missing = failRenames(t, ['ENOENT']);
    await assert.rejects(renameReplacing(`${target}.tmp`, target, 'win32', [1]), { code: 'ENOENT' });
    assert.equal(missing.calls(), 1, 'a missing file is not a busy one');
    t.mock.restoreAll();

    const held = failRenames(t, ['EBUSY', 'EBUSY', 'EBUSY']);
    await assert.rejects(renameReplacing(`${target}.tmp`, target, 'win32', [1, 1]), { code: 'EBUSY' });
    assert.equal(held.calls(), 3, 'one try and one retry per delay');
    await assert.rejects(fsp.access(target), { code: 'ENOENT' }, 'the target was never replaced');
  });
});

test('writeJsonAtomic replaces a file that a reader holds open while the write starts', async () => {
  await withWorkspace(async root => {
    const target = path.join(root, 'checkpoint.json');
    await writeJsonAtomic(target, { seq: 1 });
    // On win32 the replacing rename is refused while this handle is open, so the write must outlast it.
    const reader = await fsp.open(target, 'r');
    const write = writeJsonAtomic(target, { seq: 2 }, { syncDirectory: true });
    await new Promise<void>(resolve => setTimeout(resolve, 30));
    await reader.close();
    await write;
    assert.deepEqual(JSON.parse(await fsp.readFile(target, 'utf8')), { seq: 2 });
  });
});

test('directory sync policy: win32 ignores EPERM, EISDIR, EINVAL and ENOTSUP only; other platforms ignore nothing', () => {
  const coded = (code: string): Error => Object.assign(new Error(code), { code });
  for (const code of ['EPERM', 'EISDIR', 'EINVAL', 'ENOTSUP']) {
    assert.equal(isIgnorableDirectorySyncError(coded(code), 'win32'), true, `win32 ignores ${code}`);
    for (const platform of ['linux', 'darwin'] as const) {
      assert.equal(isIgnorableDirectorySyncError(coded(code), platform), false, `${platform} rethrows ${code}`);
    }
  }
  for (const code of ['EACCES', 'ENOENT', 'EIO', 'ENOSPC']) {
    assert.equal(isIgnorableDirectorySyncError(coded(code), 'win32'), false, `win32 rethrows ${code}`);
  }
  assert.equal(isIgnorableDirectorySyncError('EPERM', 'win32'), false, 'a non-Error is never ignorable');
  assert.equal(
    isIgnorableDirectorySyncError(new Error('no code'), 'win32'),
    false,
    'an Error without a code is never ignorable'
  );
});

test('syncDirectory flushes a real directory and rejects a missing one on linux and on win32', async () => {
  await withWorkspace(async root => {
    await syncDirectory(root);
    await assert.rejects(syncDirectory(path.join(root, 'missing'), 'linux'), { code: 'ENOENT' });
    await assert.rejects(syncDirectory(path.join(root, 'missing'), 'win32'), { code: 'ENOENT' });
  });
});

test('writeFileAtomic flushes the temp file and the directory only when asked, after the rename or the link', async t => {
  await withWorkspace(async root => {
    const { calls } = recordDiskCalls(t);
    const directory = path.basename(root);
    const flushes = (): string[] => calls.filter(call => /^(datasync|sync|rename|link) /.test(call));
    const replaced = path.join(root, 'checkpoint.json');

    assert.equal(await writeFileAtomic(replaced, 'one\n', false), true);
    assert.deepEqual(flushes(), ['rename checkpoint.json'], 'the lifecycle keeps a plain rename');
    calls.length = 0;

    assert.equal(await writeFileAtomic(replaced, 'two\n', false, { syncDirectory: true }), true);
    assert.deepEqual(flushes(), ['datasync tmp', 'rename checkpoint.json', `sync ${directory}`]);
    assert.equal(await fsp.readFile(replaced, 'utf8'), 'two\n');
    calls.length = 0;

    const created = path.join(root, 'format.json');
    assert.equal(await writeFileAtomic(created, '{"version":1}\n', true, { syncDirectory: true }), true);
    assert.deepEqual(flushes(), ['datasync tmp', 'link format.json', `sync ${directory}`]);
    calls.length = 0;

    assert.equal(await writeFileAtomic(created, '{"version":2}\n', true, { syncDirectory: true }), false);
    assert.equal(calls.includes(`sync ${directory}`), false, 'an existing file leaves nothing new to make durable');
    assert.equal(await fsp.readFile(created, 'utf8'), '{"version":1}\n');
  });
});

test('orgDirectory keys every store by the safe username the Apex log lifecycle uses', () => {
  assert.equal(safeUsername('user@example.com'), 'user@example.com');
  assert.equal(safeUsername(' user name/with:odd chars '), 'user_name_with_odd_chars');
  for (const value of [undefined, '', '   ', '.', '..']) assert.equal(safeUsername(value), 'default');
  assert.equal(orgDirectory('/repo', 'user@example.com'), path.join('/repo', 'apexlogs', 'orgs', 'user@example.com'));
  assert.equal(orgDirectory('/repo', '../../etc'), path.join('/repo', 'apexlogs', 'orgs', '.._.._etc'));
});
