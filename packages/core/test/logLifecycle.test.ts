import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ApexLogLifecycleError,
  createApexLogLifecycle,
  type ApexLogRemote,
  type StoredApexLogBody
} from '../src/index.ts';

function unavailableRemote(calls: string[]): ApexLogRemote {
  return {
    async resolveOrg() {
      calls.push('resolveOrg');
      throw new Error('Salesforce must not be consulted');
    },
    async listLogs() {
      calls.push('listLogs');
      throw new Error('Salesforce must not be consulted');
    },
    async readBody() {
      calls.push('readBody');
      throw new Error('Salesforce must not be consulted');
    }
  };
}

test('Apex Log Lifecycle falls back to a unique legacy path when org resolution is unavailable', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-local-'));
  const logId = '07L000000000001AAA';
  const username = 'demo@example.com';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(legacyPath, 'legacy body', 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.requireLocalPath({
      workspaceRoot,
      targetOrg: username,
      log: { logId }
    });

    assert.deepEqual(result, {
      logId,
      resolvedUsername: username,
      source: 'local',
      persistence: 'existing',
      localPath: legacyPath
    });
    assert.deepEqual(remoteCalls, ['resolveOrg']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle finds a canonical local path before consulting Salesforce', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-canonical-'));
  const logId = '07L000000000002AAA';
  const username = 'demo@example.com';
  const canonicalPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-20', `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
  await fs.writeFile(canonicalPath, 'canonical body', 'utf8');
  await fs.writeFile(
    path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'org.json'),
    `${JSON.stringify({ version: 1, username })}\n`,
    'utf8'
  );

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.requireLocalPath({
      workspaceRoot,
      targetOrg: username,
      log: { logId }
    });

    assert.equal(result.localPath, canonicalPath);
    assert.equal(result.persistence, 'existing');
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a linked canonical logs root before local-first resolution', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-local-first-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-local-first-external-'));
  const logId = '07L000000000041AAA';
  const username = 'linked-local@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const externalLog = path.join(externalRoot, '2026-07-20', `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(externalLog), { recursive: true });
  await fs.writeFile(externalLog, 'must remain outside the lifecycle', 'utf8');
  await fs.mkdir(orgRoot, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  try {
    await fs.symlink(externalRoot, path.join(orgRoot, 'logs'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    await assert.rejects(
      lifecycle.status({ workspaceRoot, targetOrg: username }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    await assert.rejects(
      lifecycle.availableLocalPaths({ workspaceRoot, targetOrg: username, logs: [{ logId }] }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    assert.deepEqual(remoteCalls, []);
    assert.equal(await fs.readFile(externalLog, 'utf8'), 'must remain outside the lifecycle');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a linked canonical log file before local-first resolution', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-local-file-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-local-file-external-'));
  const logId = '07L000000000042AAA';
  const username = 'linked-file@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const dayRoot = path.join(orgRoot, 'logs', '2026-07-20');
  const externalLog = path.join(externalRoot, `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(dayRoot, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  await fs.writeFile(externalLog, 'must not become a dependable local log', 'utf8');
  try {
    await fs.symlink(externalLog, path.join(dayRoot, `${logId}.log`), 'file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit file links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a linked legacy log before returning it as locally available', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-legacy-file-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-legacy-file-external-'));
  const logId = '07L000000000044AAA';
  const username = 'linked-legacy@example.com';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  const externalLog = path.join(externalRoot, `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(externalLog, 'must not be exposed as a local log', 'utf8');
  try {
    await fs.symlink(externalLog, legacyPath, 'file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit file links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    await assert.rejects(
      lifecycle.availableLocalPaths({ workspaceRoot, logs: [{ logId }] }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    assert.deepEqual(remoteCalls, ['resolveOrg']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects linked org metadata before resolving a local selector', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-org-metadata-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-org-metadata-external-'));
  const logId = '07L000000000043AAA';
  const username = 'linked-metadata@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const externalMetadata = path.join(externalRoot, 'org.json');
  const remoteCalls: string[] = [];

  await fs.mkdir(orgRoot, { recursive: true });
  await fs.writeFile(externalMetadata, `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  try {
    await fs.symlink(externalMetadata, path.join(orgRoot, 'org.json'), 'file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit file links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle acquires a missing body and returns its canonical local path', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-remote-'));
  const logId = '07L000000000003AAA';
  const username = 'resolved@example.com';
  const calls: string[] = [];
  const remote: ApexLogRemote = {
    async resolveOrg(targetOrg) {
      calls.push(`resolve:${targetOrg}`);
      return { username, alias: 'demo' };
    },
    async listLogs() {
      throw new Error('listLogs is not used by requireLocalPath');
    },
    async readBody(request) {
      calls.push(`read:${request.org.username}:${request.logId}`);
      return 'remote body';
    }
  };

  const lifecycle = createApexLogLifecycle({ remote });
  try {
    const result = await lifecycle.requireLocalPath({
      workspaceRoot,
      targetOrg: 'demo',
      log: { logId, startTime: '2026-07-20T14:30:00.000Z' }
    });

    const expectedPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-20', `${logId}.log`);
    assert.deepEqual(result, {
      logId,
      startTime: '2026-07-20T14:30:00.000Z',
      resolvedUsername: username,
      source: 'remote',
      persistence: 'written',
      localPath: expectedPath
    });
    assert.equal(await fs.readFile(result.localPath, 'utf8'), 'remote body');
    assert.deepEqual(calls, ['resolve:demo', `read:${username}:${logId}`]);
    assert.deepEqual(
      (await fs.readdir(path.dirname(expectedPath))).sort(),
      [`${logId}.log`],
      'temporary files must not remain beside the canonical log'
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle protects materialized workspace logs through the existing gitignore', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-gitignore-'));
  const logId = '07L000000000037AAA';
  const username = 'gitignore@example.com';
  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  await fs.writeFile(gitignorePath, 'node_modules/\n', 'utf8');
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username };
      },
      async listLogs() {
        throw new Error('listLogs is not used by requireLocalPath');
      },
      async readBody() {
        return 'sensitive Salesforce log';
      }
    }
  });

  try {
    const [result, concurrentResult] = await Promise.all([
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } })
    ]);

    assert.equal(await fs.readFile(result.localPath, 'utf8'), 'sensitive Salesforce log');
    assert.equal(concurrentResult.localPath, result.localPath);
    assert.equal(await fs.readFile(gitignorePath, 'utf8'), 'node_modules/\napexlogs/\n');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle contains encoded org identities beneath the canonical root', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-safe-org-'));
  const logId = '07L000000000027AAA';
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: '..' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return 'contained body';
      }
    }
  });

  try {
    const result = await lifecycle.requireLocalPath({ workspaceRoot, targetOrg: '..', log: { logId } });
    const canonicalRoot = path.join(workspaceRoot, 'apexlogs', 'orgs');

    assert.equal(result.localPath, path.join(canonicalRoot, 'default', 'logs', 'unknown-date', `${logId}.log`));
    assert.equal(path.relative(canonicalRoot, result.localPath).startsWith('..'), false);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle reads a local body with truncation and provenance', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-read-'));
  const logId = '07L000000000004AAA';
  const username = 'reader@example.com';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(legacyPath, 'abcdef', 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result: StoredApexLogBody = await lifecycle.read({
      workspaceRoot,
      targetOrg: username,
      log: { logId },
      maxBytes: 3
    });

    assert.deepEqual(result, {
      logId,
      resolvedUsername: username,
      source: 'local',
      persistence: 'existing',
      localPath: legacyPath,
      body: 'abc',
      sizeBytes: 6,
      truncated: true
    });
    assert.deepEqual(remoteCalls, ['resolveOrg']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle shares acquisition while cancelling callers independently', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-shared-'));
  const logId = '07L000000000005AAA';
  const username = 'shared@example.com';
  const cancelledCaller = new AbortController();
  let notifyReadStarted!: () => void;
  let releaseRead!: () => void;
  const readStarted = new Promise<void>(resolve => {
    notifyReadStarted = resolve;
  });
  const readGate = new Promise<void>(resolve => {
    releaseRead = resolve;
  });
  let readCalls = 0;
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      throw new Error('listLogs is not used by requireLocalPath');
    },
    async readBody(_request, signal) {
      readCalls += 1;
      notifyReadStarted();
      await new Promise<void>((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('read aborted')), { once: true });
        void readGate.then(resolve);
      });
      return 'shared body';
    }
  };

  let notifySecondJoined!: () => void;
  const secondJoined = new Promise<void>(resolve => {
    notifySecondJoined = resolve;
  });

  const lifecycle = createApexLogLifecycle({ remote });
  try {
    const first = lifecycle.requireLocalPath(
      { workspaceRoot, targetOrg: 'shared', log: { logId } },
      { signal: cancelledCaller.signal }
    );
    await readStarted;
    const second = lifecycle.requireLocalPath(
      { workspaceRoot, targetOrg: 'shared', log: { logId } },
      {
        observe: event => {
          if (event.phase === 'acquiring-remote') notifySecondJoined();
        }
      }
    );

    await secondJoined;
    cancelledCaller.abort();
    releaseRead();

    await assert.rejects(first, error => error instanceof ApexLogLifecycleError && error.code === 'cancelled');
    const result = await second;
    assert.equal(await fs.readFile(result.localPath, 'utf8'), 'shared body');
    assert.equal(readCalls, 1);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle keeps the first complete body when independent writers race', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-writer-race-'));
  const username = 'race@example.com';
  const logId = '07L000000000034AAA';
  let releaseWriters!: () => void;
  const writerGate = new Promise<void>(resolve => {
    releaseWriters = resolve;
  });
  const createRemote = (body: string): ApexLogRemote => ({
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [];
    },
    async readBody() {
      await writerGate;
      return body;
    }
  });
  const first = createApexLogLifecycle({ remote: createRemote('first complete body') });
  const second = createApexLogLifecycle({ remote: createRemote('second complete body') });

  try {
    const requests = [first, second].map(lifecycle =>
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } })
    );
    releaseWriters();
    const results = await Promise.all(requests);

    assert.deepEqual(results.map(result => result.persistence).sort(), ['existing', 'written']);
    assert.ok(
      ['first complete body', 'second complete body'].includes(await fs.readFile(results[0]!.localPath, 'utf8'))
    );
  } finally {
    first.dispose();
    second.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Tail-style read returns a remote body when local persistence fails', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-best-effort-'));
  const logId = '07L000000000006AAA';
  const username = 'tail@example.com';
  await fs.writeFile(path.join(workspaceRoot, 'apexlogs'), 'blocks directory creation', 'utf8');

  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      throw new Error('listLogs is not used by read');
    },
    async readBody() {
      return 'tail body';
    }
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    const result = await lifecycle.read({
      workspaceRoot,
      targetOrg: username,
      log: { logId },
      persistence: 'best-effort'
    });

    assert.equal(result.body, 'tail body');
    assert.equal(result.source, 'remote');
    assert.equal(result.persistence, 'failed');
    assert.equal(result.localPath, undefined);
    assert.ok(result.persistenceError instanceof ApexLogLifecycleError);
    assert.equal(result.persistenceError.code, 'local-persistence');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Tail-style read returns a legacy body when canonical materialization fails', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-best-effort-local-'));
  const logId = '07L000000000026AAA';
  const username = 'tail-local@example.com';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(legacyPath, 'legacy tail body', 'utf8');
  await fs.writeFile(path.join(workspaceRoot, 'apexlogs', 'orgs'), 'blocks canonical directory', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    const result = await lifecycle.read({
      workspaceRoot,
      targetOrg: username,
      log: { logId, startTime: '2026-07-20T12:00:00.000Z' },
      persistence: 'best-effort'
    });

    assert.equal(result.body, 'legacy tail body');
    assert.equal(result.source, 'local');
    assert.equal(result.persistence, 'failed');
    assert.equal(result.localPath, undefined);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle materializes a legacy body when its start time is known', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-materialize-'));
  const logId = '07L000000000007AAA';
  const username = 'legacy@example.com';
  const startTime = '2026-07-19T23:45:00.000Z';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  const remoteCalls: string[] = [];
  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(legacyPath, 'legacy materialized body', 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.requireLocalPath({
      workspaceRoot,
      targetOrg: username,
      log: { logId, startTime }
    });

    const expectedPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-19', `${logId}.log`);
    assert.equal(result.localPath, expectedPath);
    assert.equal(result.source, 'local');
    assert.equal(result.persistence, 'written');
    assert.equal(await fs.readFile(expectedPath, 'utf8'), 'legacy materialized body');
    assert.equal(await fs.readFile(legacyPath, 'utf8'), 'legacy materialized body');
    assert.deepEqual(remoteCalls, ['resolveOrg']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle reports available and missing local paths without remote acquisition', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-available-'));
  const username = 'search@example.com';
  const availableId = '07L000000000008AAA';
  const missingId = '07L000000000009AAA';
  const availablePath = path.join(workspaceRoot, 'apexlogs', `${username}_${availableId}.log`);
  const remoteCalls: string[] = [];
  await fs.mkdir(path.dirname(availablePath), { recursive: true });
  await fs.writeFile(availablePath, 'searchable', 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.availableLocalPaths({
      workspaceRoot,
      targetOrg: username,
      logs: [{ logId: availableId }, { logId: missingId }]
    });

    assert.deepEqual(
      result.available.map(file => file.logId),
      [availableId]
    );
    assert.equal(result.available[0]?.localPath, availablePath);
    assert.deepEqual(result.missing, [{ logId: missingId }]);
    assert.deepEqual(result.failures, []);
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle accepts a unique cross-org local match when no org is selected', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-unique-org-'));
  const username = 'unique@example.com';
  const logId = '07L000000000021AAA';
  const localPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-20', `${logId}.log`);
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'unique body', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    const result = await lifecycle.availableLocalPaths({ workspaceRoot, logs: [{ logId }] });
    assert.equal(result.available[0]?.resolvedUsername, username);
    assert.equal(result.available[0]?.localPath, localPath);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(result.failures, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects an ambiguous cross-org local match', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-ambiguous-org-'));
  const logId = '07L000000000028AAA';
  for (const username of ['first@example.com', 'second@example.com']) {
    const localPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-20', `${logId}.log`);
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await fs.writeFile(localPath, username, 'utf8');
  }
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, log: { logId } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'org-resolution'
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle treats canonical and legacy copies for one org as one local match', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-coexisting-layouts-'));
  const username = 'coexisting@example.com';
  const logId = '07L000000000025AAA';
  const canonicalPath = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-20', `${logId}.log`);
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
  await fs.writeFile(canonicalPath, 'canonical body', 'utf8');
  await fs.writeFile(legacyPath, 'legacy body', 'utf8');
  const remoteCalls: string[] = [];
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });

  try {
    const result = await lifecycle.requireLocalPath({ workspaceRoot, log: { logId } });

    assert.equal(result.localPath, canonicalPath);
    assert.equal(result.resolvedUsername, username);
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle emits structured progress and ignores observer failures', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-observer-'));
  const username = 'observer@example.com';
  const logId = '07L000000000022AAA';
  const localPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'observer body', 'utf8');
  const phases: string[] = [];
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    const result = await lifecycle.requireLocalPath(
      { workspaceRoot, targetOrg: username, log: { logId } },
      {
        observe: event => {
          phases.push(event.phase);
          if (event.phase === 'checking-local') throw new Error('observer failure');
          if (event.phase === 'completed') return Promise.reject(new Error('async observer failure'));
        }
      }
    );
    assert.equal(result.localPath, localPath);
    assert.deepEqual(phases, ['started', 'checking-local', 'resolving-org', 'completed']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects invalid log identities before any dependency work', async () => {
  const remoteCalls: string[] = [];
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({
        workspaceRoot: '/tmp/alv-invalid-log-test',
        targetOrg: 'invalid@example.com',
        log: { logId: '../not-a-log' }
      }),
      error => error instanceof ApexLogLifecycleError && error.code === 'invalid-log'
    );
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
  }
});

test('Apex Log Lifecycle sync materializes local bodies, downloads missing bodies, and advances its checkpoint', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-sync-'));
  const username = 'sync@example.com';
  const cachedId = '07L000000000010AAA';
  const remoteId = '07L000000000011AAA';
  const cachedPath = path.join(workspaceRoot, 'apexlogs', `${username}_${cachedId}.log`);
  await fs.mkdir(path.dirname(cachedPath), { recursive: true });
  await fs.writeFile(cachedPath, 'cached body', 'utf8');

  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [
        { logId: remoteId, startTime: '2026-07-20T11:00:00.000Z' },
        { logId: cachedId, startTime: '2026-07-19T10:00:00.000Z' }
      ];
    },
    async readBody(request) {
      if (request.logId !== remoteId) throw new Error('cached body must not be downloaded');
      return 'downloaded body';
    }
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    const result = await lifecycle.sync({ workspaceRoot, targetOrg: 'sync', concurrency: 2 });

    assert.equal(result.status, 'success');
    assert.equal(result.resolvedUsername, username);
    assert.equal(result.materialized, 1);
    assert.equal(result.downloaded, 1);
    assert.equal(result.failures.length, 0);
    assert.deepEqual(result.checkpoint, {
      advanced: true,
      lastLogId: remoteId,
      lastStartTime: '2026-07-20T11:00:00.000Z'
    });
    assert.equal(
      JSON.parse(await fs.readFile(path.join(workspaceRoot, 'apexlogs', '.alv', 'version.json'), 'utf8')),
      1
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle status reports logical sync state without layout paths', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-status-'));
  const username = 'status@example.com';
  const logId = '07L000000000012AAA';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [{ logId, startTime: '2026-07-20T12:00:00.000Z' }];
    },
    async readBody() {
      return 'status body';
    }
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    await lifecycle.sync({ workspaceRoot, targetOrg: username });
    const status = await lifecycle.status({ workspaceRoot, targetOrg: username });

    assert.equal(status.resolvedUsername, username);
    assert.equal(status.localLogCount, 1);
    assert.equal(status.hasState, true);
    assert.equal(status.hasCheckpoint, true);
    assert.equal(status.lastSyncedLogId, logId);
    assert.deepEqual(status.lastSync, {
      existing: 0,
      materialized: 0,
      downloaded: 1,
      failed: 0
    });
    assert.equal('stateFile' in status, false);
    assert.equal('apexlogsRoot' in status, false);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle triages a local log through the shared acquisition seam', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-triage-'));
  const username = 'triage@example.com';
  const logId = '07L000000000013AAA';
  const localPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  const remoteCalls: string[] = [];
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, '12:00:00.0|FATAL_ERROR|System.NullPointerException: boom', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });

  try {
    const result = await lifecycle.triage({
      workspaceRoot,
      targetOrg: username,
      logs: [{ logId }]
    });

    assert.equal(result.entries[0]?.status, 'triaged');
    const entry = result.entries[0];
    if (entry?.status !== 'triaged') assert.fail('expected a triaged entry');
    assert.equal(entry.file.localPath, localPath);
    assert.equal(entry.summary.hasErrors, true);
    assert.equal(entry.summary.primaryReason, 'Fatal exception');
    assert.deepEqual(remoteCalls, ['resolveOrg']);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle purge removes only expired canonical files allowed by policy', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-purge-'));
  const username = 'purge@example.com';
  const expiredId = '07L000000000014AAA';
  const keptId = '07L000000000015AAA';
  const legacyId = '07L000000000016AAA';
  const logsDir = path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'logs', '2026-07-18');
  const expiredPath = path.join(logsDir, `${expiredId}.log`);
  const keptPath = path.join(logsDir, `${keptId}.log`);
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `${username}_${legacyId}.log`);
  await fs.mkdir(logsDir, { recursive: true });
  await fs.writeFile(
    path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'org.json'),
    `${JSON.stringify({ version: 1, username })}\n`,
    'utf8'
  );
  await fs.writeFile(expiredPath, 'expired', 'utf8');
  await fs.writeFile(keptPath, 'kept', 'utf8');
  await fs.writeFile(legacyPath, 'legacy', 'utf8');
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await fs.utimes(expiredPath, old, old);
  await fs.utimes(keptPath, old, old);
  await fs.utimes(legacyPath, old, old);

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });
  try {
    const result = await lifecycle.purge({
      workspaceRoot,
      targetOrg: username,
      policy: { maxAgeMs: 60 * 60 * 1000, keepLogIds: [keptId] }
    });

    assert.deepEqual(result, { inspected: 2, removed: 1, kept: 1, failures: [] });
    await assert.rejects(fs.access(expiredPath), error => (error as NodeJS.ErrnoException).code === 'ENOENT');
    assert.equal(await fs.readFile(keptPath, 'utf8'), 'kept');
    assert.equal(await fs.readFile(legacyPath, 'utf8'), 'legacy');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle purge ignores symlinks and unsupported cache directories', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-purge-links-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-purge-external-'));
  const linkedId = '07L000000000029AAA';
  const unsupportedId = '07L000000000030AAA';
  const linkedRootId = '07L000000000031AAA';
  const externalPath = path.join(externalRoot, `${linkedId}.log`);
  const externalDayPath = path.join(externalRoot, '2026-07-20', `${linkedRootId}.log`);
  const validDay = path.join(workspaceRoot, 'apexlogs', 'orgs', 'safe@example.com', 'logs', '2026-07-20');
  const unsupportedPath = path.join(
    workspaceRoot,
    'apexlogs',
    'orgs',
    'safe@example.com',
    'logs',
    'not-a-day',
    `${unsupportedId}.log`
  );
  await fs.mkdir(validDay, { recursive: true });
  await fs.mkdir(path.dirname(unsupportedPath), { recursive: true });
  await fs.mkdir(path.dirname(externalDayPath), { recursive: true });
  const linkedOrgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', 'linked@example.com');
  await fs.mkdir(linkedOrgRoot, { recursive: true });
  for (const username of ['safe@example.com', 'linked@example.com']) {
    await fs.writeFile(
      path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'org.json'),
      `${JSON.stringify({ version: 1, username })}\n`,
      'utf8'
    );
  }
  await fs.writeFile(externalPath, 'external', 'utf8');
  await fs.writeFile(externalDayPath, 'external through linked logs root', 'utf8');
  await fs.writeFile(unsupportedPath, 'unsupported', 'utf8');
  try {
    await fs.symlink(externalPath, path.join(validDay, `${linkedId}.log`), 'file');
    await fs.symlink(externalRoot, path.join(linkedOrgRoot, 'logs'), 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(String((error as NodeJS.ErrnoException).code))) {
      t.skip('filesystem does not permit symlink creation');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    const safeResult = await lifecycle.purge({
      workspaceRoot,
      targetOrg: 'safe@example.com',
      policy: { maxAgeMs: 0 }
    });
    const linkedResult = await lifecycle.purge({
      workspaceRoot,
      targetOrg: 'linked@example.com',
      policy: { maxAgeMs: 0 }
    });

    assert.deepEqual(safeResult, { inspected: 0, removed: 0, kept: 0, failures: [] });
    assert.deepEqual(linkedResult, { inspected: 0, removed: 0, kept: 0, failures: [] });
    assert.equal(await fs.readFile(externalPath, 'utf8'), 'external');
    assert.equal(await fs.readFile(externalDayPath, 'utf8'), 'external through linked logs root');
    assert.equal(await fs.readFile(unsupportedPath, 'utf8'), 'unsupported');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle purge rejects cancellation before traversal', async () => {
  const controller = new AbortController();
  controller.abort();
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    await assert.rejects(
      lifecycle.purge(
        { workspaceRoot: path.resolve('/tmp/alv-lifecycle-cancelled-purge'), policy: { maxAgeMs: 0 } },
        { signal: controller.signal }
      ),
      error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
    );
  } finally {
    lifecycle.dispose();
  }
});

test('Apex Log Lifecycle purge resolves the default org instead of traversing every org', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-purge-default-'));
  const defaultUsername = 'default-purge@example.com';
  const otherUsername = 'other-purge@example.com';
  const defaultId = '07L000000000038AAA';
  const otherId = '07L000000000039AAA';
  const createCanonical = async (username: string, logId: string): Promise<string> => {
    const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
    const localPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await fs.writeFile(localPath, username, 'utf8');
    // A file written in the same millisecond can report an mtime after Date.now(), which maxAgeMs: 0 would keep.
    const anHourAgo = new Date(Date.now() - 3_600_000);
    await fs.utimes(localPath, anHourAgo, anHourAgo);
    await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
    return localPath;
  };
  const defaultPath = await createCanonical(defaultUsername, defaultId);
  const otherPath = await createCanonical(otherUsername, otherId);
  const resolvedSelectors: Array<string | undefined> = [];
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg(targetOrg) {
        resolvedSelectors.push(targetOrg);
        return { username: defaultUsername };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    const result = await lifecycle.purge({ workspaceRoot, policy: { maxAgeMs: 0 } });

    assert.deepEqual(resolvedSelectors, [undefined]);
    assert.deepEqual(result, { inspected: 1, removed: 1, kept: 0, failures: [] });
    await assert.rejects(fs.access(defaultPath), error => (error as NodeJS.ErrnoException).code === 'ENOENT');
    assert.equal(await fs.readFile(otherPath, 'utf8'), otherUsername);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle does not treat an unresolved purge selector as storage identity', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-purge-selector-'));
  const selector = 'unresolved-alias';
  const logId = '07L000000000032AAA';
  const localPath = path.join(workspaceRoot, 'apexlogs', 'orgs', selector, 'logs', '2026-07-20', `${logId}.log`);
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'must remain', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    await assert.rejects(
      lifecycle.purge({ workspaceRoot, targetOrg: selector, policy: { maxAgeMs: 0 } }),
      error => error instanceof ApexLogLifecycleError && error.code === 'org-resolution'
    );
    assert.equal(await fs.readFile(localPath, 'utf8'), 'must remain');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle persists org identity so aliases work offline', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-alias-'));
  const username = 'alias-user@example.com';
  const alias = 'demo';
  const logId = '07L000000000017AAA';
  const online = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username, alias, instanceUrl: 'https://example.my.salesforce.com' };
      },
      async listLogs() {
        return [{ logId, startTime: '2026-07-20T12:00:00.000Z' }];
      },
      async readBody() {
        return 'offline body';
      }
    }
  });

  try {
    await online.sync({ workspaceRoot, targetOrg: alias });
  } finally {
    online.dispose();
  }

  const remoteCalls: string[] = [];
  const offline = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await offline.requireLocalPath({
      workspaceRoot,
      targetOrg: alias,
      log: { logId }
    });

    assert.equal(result.resolvedUsername, username);
    assert.equal(await fs.readFile(result.localPath, 'utf8'), 'offline body');
    assert.deepEqual(remoteCalls, []);
    const metadata = JSON.parse(
      await fs.readFile(path.join(workspaceRoot, 'apexlogs', 'orgs', username, 'org.json'), 'utf8')
    );
    assert.deepEqual(metadata, {
      version: 1,
      username,
      targetOrg: alias,
      safeTargetOrg: username,
      resolvedUsername: username,
      alias,
      instanceUrl: 'https://example.my.salesforce.com',
      updatedAt: metadata.updatedAt
    });
    assert.equal(typeof metadata.updatedAt, 'string');
  } finally {
    offline.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle keeps the previous checkpoint after a partial sync', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-partial-'));
  const username = 'partial@example.com';
  const previousId = '07L000000000018AAA';
  const failingId = '07L000000000019AAA';
  const completedId = '07L000000000035AAA';
  let failing = true;
  const bodyCalls = new Map<string, number>();
  let rows = [{ logId: previousId, startTime: '2026-07-19T12:00:00.000Z' }];
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return rows;
    },
    async readBody({ logId }) {
      bodyCalls.set(logId, (bodyCalls.get(logId) ?? 0) + 1);
      if (logId === failingId && failing) throw new Error('body unavailable');
      return `body for ${logId}`;
    }
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    await lifecycle.sync({ workspaceRoot, targetOrg: username });
    rows = [
      { logId: failingId, startTime: '2026-07-20T12:00:00.000Z' },
      { logId: completedId, startTime: '2026-07-20T11:00:00.000Z' },
      { logId: previousId, startTime: '2026-07-19T12:00:00.000Z' }
    ];

    const result = await lifecycle.sync({ workspaceRoot, targetOrg: username });

    assert.equal(result.status, 'partial');
    assert.equal(result.failures[0]?.error.code, 'remote-acquisition');
    assert.deepEqual(result.checkpoint, {
      advanced: false,
      lastLogId: previousId,
      lastStartTime: '2026-07-19T12:00:00.000Z'
    });
    const status = await lifecycle.status({ workspaceRoot, targetOrg: username });
    assert.equal(status.lastSyncedLogId, previousId);
    assert.equal(status.lastSync.failed, 1);

    failing = false;
    const retry = await lifecycle.sync({ workspaceRoot, targetOrg: username });

    assert.equal(retry.status, 'success');
    assert.equal(retry.existing, 1);
    assert.equal(retry.downloaded, 1);
    assert.equal(bodyCalls.get(completedId), 1);
    assert.deepEqual(retry.checkpoint, {
      advanced: true,
      lastLogId: failingId,
      lastStartTime: '2026-07-20T12:00:00.000Z'
    });
    assert.equal((await lifecycle.status({ workspaceRoot, targetOrg: username })).lastSync.failed, 0);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle merges a concurrent shared sync-state writer without regressing its checkpoint', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-shared-state-'));
  const username = 'core-writer@example.com';
  const otherUsername = 'cli-writer@example.com';
  const coreLogId = '07L000000000038AAA';
  const newerLogId = '07L000000000039AAA';
  let bodyStartedResolve!: () => void;
  const bodyStarted = new Promise<void>(resolve => {
    bodyStartedResolve = resolve;
  });
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username };
      },
      async listLogs() {
        return [{ logId: coreLogId, startTime: '2026-07-20T12:00:00.000Z' }];
      },
      async readBody() {
        bodyStartedResolve();
        return 'shared state body';
      }
    }
  });
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const stateFile = path.join(stateDirectory, 'sync-state.json');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');

  try {
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, 'external-writer', { flag: 'wx' });
    const syncing = lifecycle.sync({ workspaceRoot, targetOrg: username });
    await bodyStarted;
    await fs.writeFile(
      stateFile,
      `${JSON.stringify(
        {
          version: 1,
          extensionField: 'preserved',
          orgs: {
            [username]: {
              lastSyncedLogId: newerLogId,
              lastSyncedStartTime: '2026-07-21T12:00:00.000Z',
              customOrgField: 'preserved'
            },
            [otherUsername]: { lastSyncedLogId: '07L000000000040AAA', customOtherField: true }
          }
        },
        null,
        2
      )}\n`
    );
    await fs.rm(lockFile);

    const result = await syncing;
    const document = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    // The other writer's newer checkpoint stays, so this sync did not advance it.
    assert.deepEqual(result.checkpoint, {
      advanced: false,
      lastLogId: newerLogId,
      lastStartTime: '2026-07-21T12:00:00.000Z'
    });
    assert.equal(document.extensionField, 'preserved');
    assert.equal(document.orgs[username].customOrgField, 'preserved');
    assert.equal(document.orgs[otherUsername].customOtherField, true);
    assert.equal(
      await fs.stat(lockFile).then(
        () => true,
        () => false
      ),
      false
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle initializes the shared version marker idempotently across simultaneous syncs', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-concurrent-version-'));
  const versionFile = path.join(workspaceRoot, 'apexlogs', '.alv', 'version.json');
  const stateFile = path.join(workspaceRoot, 'apexlogs', '.alv', 'sync-state.json');
  const originalRename = fs.rename;
  let releaseSecondRename!: () => void;
  const secondRenameReached = new Promise<void>(resolve => {
    releaseSecondRename = resolve;
  });
  let versionRenameCount = 0;
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg(targetOrg) {
        return { username: String(targetOrg) };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    fs.rename = (async (...args: Parameters<typeof fs.rename>) => {
      if (path.resolve(String(args[1])) === path.resolve(versionFile)) {
        const ordinal = ++versionRenameCount;
        if (ordinal === 1) await secondRenameReached;
        if (ordinal === 2) {
          releaseSecondRename();
          const error = new Error('simulated simultaneous Windows replacement') as NodeJS.ErrnoException;
          error.code = 'EPERM';
          throw error;
        }
      }
      return originalRename(...args);
    }) as typeof fs.rename;

    const results = await Promise.allSettled([
      lifecycle.sync({ workspaceRoot, targetOrg: 'first-initializer@example.com' }),
      lifecycle.sync({ workspaceRoot, targetOrg: 'second-initializer@example.com' })
    ]);

    assert.deepEqual(
      results.map(result => result.status),
      ['fulfilled', 'fulfilled']
    );
    assert.equal(JSON.parse(await fs.readFile(versionFile, 'utf8')), 1);
    const state = JSON.parse(await fs.readFile(stateFile, 'utf8')) as { orgs: Record<string, unknown> };
    assert.deepEqual(Object.keys(state.orgs).sort(), [
      'first-initializer@example.com',
      'second-initializer@example.com'
    ]);
  } finally {
    fs.rename = originalRename;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects an incompatible shared version marker without replacing it', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-incompatible-version-'));
  const versionFile = path.join(workspaceRoot, 'apexlogs', '.alv', 'version.json');
  let listCalls = 0;
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'incompatible-version@example.com' };
      },
      async listLogs() {
        listCalls += 1;
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    await fs.mkdir(path.dirname(versionFile), { recursive: true });
    await fs.writeFile(versionFile, '2\n', 'utf8');

    await assert.rejects(
      lifecycle.sync({ workspaceRoot, targetOrg: 'incompatible-version@example.com' }),
      error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
    );
    assert.equal(await fs.readFile(versionFile, 'utf8'), '2\n');
    assert.equal(listCalls, 0);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle retries when a shared sync-state lock is released before inspection', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-released-state-lock-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const originalLstat = fs.lstat;
  let releasedDuringInspection = false;
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'released-lock@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, 'completed-external-writer', { flag: 'wx' });
    fs.lstat = (async (target: Parameters<typeof fs.lstat>[0]) => {
      if (!releasedDuringInspection && path.resolve(String(target)) === path.resolve(lockFile)) {
        releasedDuringInspection = true;
        await fs.rm(lockFile);
        const error = new Error('lock was released') as NodeJS.ErrnoException;
        error.code = 'ENOENT';
        throw error;
      }
      return originalLstat(target);
    }) as typeof fs.lstat;

    const result = await lifecycle.sync({ workspaceRoot, targetOrg: 'released-lock@example.com' });

    assert.equal(releasedDuringInspection, true);
    assert.equal(result.status, 'success');
    assert.equal(await fs.readFile(path.join(stateDirectory, 'sync-state.json'), 'utf8').then(Boolean), true);
  } finally {
    fs.lstat = originalLstat;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle never reclaims a stale lock whose versioned owner is alive', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-live-state-lock-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const owner = `${JSON.stringify({ version: 1, pid: process.pid, token: '11111111-1111-4111-8111-111111111111' })}`;
  const controller = new AbortController();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'live-lock@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, owner, { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));
    const cancellation = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'live-lock@example.com' }, { signal: controller.signal }),
        error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
      );
    } finally {
      clearTimeout(cancellation);
    }
    assert.equal(await fs.readFile(lockFile, 'utf8'), owner);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle never automatically reclaims a stale legacy lock', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-legacy-state-lock-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const controller = new AbortController();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'legacy-lock@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, 'legacy-owner-token', { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));
    const cancellation = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'legacy-lock@example.com' }, { signal: controller.signal }),
        error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
      );
    } finally {
      clearTimeout(cancellation);
    }
    assert.equal(await fs.readFile(lockFile, 'utf8'), 'legacy-owner-token');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle never automatically reclaims a noncanonical versioned lock', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-noncanonical-state-lock-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const owner = '{ "version": 1, "pid": 99999994, "token": "55555555-5555-4555-8555-555555555555" }';
  const originalKill = process.kill;
  const controller = new AbortController();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'noncanonical-lock@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
      if (pid === 99_999_994) {
        const error = new Error('owner is dead') as NodeJS.ErrnoException;
        error.code = 'ESRCH';
        throw error;
      }
      return originalKill(pid, signal);
    }) as typeof process.kill;
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, owner, { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));
    const cancellation = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'noncanonical-lock@example.com' }, { signal: controller.signal }),
        error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
      );
    } finally {
      clearTimeout(cancellation);
    }
    assert.equal(await fs.readFile(lockFile, 'utf8'), owner);
  } finally {
    process.kill = originalKill;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle reclaims a dead versioned owner through a permanent election marker', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-dead-state-lock-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const deadPid = 99_999_991;
  const token = '22222222-2222-4222-8222-222222222222';
  const owner = JSON.stringify({ version: 1, pid: deadPid, token });
  const markerFile = `${lockFile}.reclaim-${token}`;
  const originalKill = process.kill;
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'dead-lock@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
      if (pid === deadPid) {
        const error = new Error('owner is dead') as NodeJS.ErrnoException;
        error.code = 'ESRCH';
        throw error;
      }
      return originalKill(pid, signal);
    }) as typeof process.kill;
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, owner, { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));

    const result = await lifecycle.sync({ workspaceRoot, targetOrg: 'dead-lock@example.com' });

    assert.equal(result.status, 'success');
    assert.equal(await fs.readFile(markerFile, 'utf8'), owner);
    await assert.rejects(fs.lstat(lockFile), error => (error as NodeJS.ErrnoException).code === 'ENOENT');
  } finally {
    process.kill = originalKill;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle fails closed when a dead owner already has an orphaned reclaim marker', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-orphan-reclaim-marker-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const deadPid = 99_999_992;
  const token = '33333333-3333-4333-8333-333333333333';
  const owner = JSON.stringify({ version: 1, pid: deadPid, token });
  const markerFile = `${lockFile}.reclaim-${token}`;
  const originalKill = process.kill;
  const controller = new AbortController();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'orphan-marker@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
      if (pid === deadPid) {
        const error = new Error('owner is dead') as NodeJS.ErrnoException;
        error.code = 'ESRCH';
        throw error;
      }
      return originalKill(pid, signal);
    }) as typeof process.kill;
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, owner, { flag: 'wx' });
    await fs.writeFile(markerFile, owner, { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));
    const cancellation = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'orphan-marker@example.com' }, { signal: controller.signal }),
        error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
      );
    } finally {
      clearTimeout(cancellation);
    }
    assert.equal(await fs.readFile(lockFile, 'utf8'), owner);
    assert.equal(await fs.readFile(markerFile, 'utf8'), owner);
  } finally {
    process.kill = originalKill;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle serializes two reclaimers after electing one dead-owner reclaimer', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-two-reclaimers-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const deadPid = 99_999_993;
  const token = '44444444-4444-4444-8444-444444444444';
  const owner = JSON.stringify({ version: 1, pid: deadPid, token });
  const markerFile = `${lockFile}.reclaim-${token}`;
  const originalKill = process.kill;
  let releaseFirstList!: () => void;
  let releaseSecondList!: () => void;
  const firstListed = new Promise<void>(resolve => {
    releaseFirstList = resolve;
  });
  const secondListed = new Promise<void>(resolve => {
    releaseSecondList = resolve;
  });
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg(targetOrg) {
        if (targetOrg === 'second-reclaimer@example.com') await firstListed;
        return { username: String(targetOrg) };
      },
      async listLogs({ org }) {
        if (org.username === 'first-reclaimer@example.com') {
          releaseFirstList();
          await secondListed;
        } else {
          releaseSecondList();
        }
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
      if (pid === deadPid) {
        const error = new Error('owner is dead') as NodeJS.ErrnoException;
        error.code = 'ESRCH';
        throw error;
      }
      return originalKill(pid, signal);
    }) as typeof process.kill;
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, owner, { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));

    const [first, second] = await Promise.all([
      lifecycle.sync({ workspaceRoot, targetOrg: 'first-reclaimer@example.com' }),
      lifecycle.sync({ workspaceRoot, targetOrg: 'second-reclaimer@example.com' })
    ]);

    assert.equal(first.status, 'success');
    assert.equal(second.status, 'success');
    assert.equal(await fs.readFile(markerFile, 'utf8'), owner);
    const state = JSON.parse(await fs.readFile(path.join(stateDirectory, 'sync-state.json'), 'utf8')) as {
      orgs: Record<string, unknown>;
    };
    assert.deepEqual(Object.keys(state.orgs).sort(), ['first-reclaimer@example.com', 'second-reclaimer@example.com']);
    await assert.rejects(fs.lstat(lockFile), error => (error as NodeJS.ErrnoException).code === 'ENOENT');
  } finally {
    process.kill = originalKill;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle uses a monotonic timeout while the wall clock jumps', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-monotonic-lock-timeout-'));
  const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
  const lockFile = path.join(stateDirectory, 'sync-state.lock');
  const originalNow = Date.now;
  const controller = new AbortController();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'monotonic-timeout@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });

  try {
    await fs.mkdir(stateDirectory, { recursive: true });
    await fs.writeFile(lockFile, 'legacy-owner-token', { flag: 'wx' });
    await fs.utimes(lockFile, new Date(0), new Date(0));
    let calls = 0;
    const base = originalNow();
    Date.now = () => base + calls++ * 60_000;
    const cancellation = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'monotonic-timeout@example.com' }, { signal: controller.signal }),
        error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
      );
    } finally {
      clearTimeout(cancellation);
    }
  } finally {
    Date.now = originalNow;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle propagates lock inspection and release I/O failures', async t => {
  await t.test('inspection', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-lock-inspection-io-'));
    const stateDirectory = path.join(workspaceRoot, 'apexlogs', '.alv');
    const lockFile = path.join(stateDirectory, 'sync-state.lock');
    const originalReadFile = fs.readFile;
    const lifecycle = createApexLogLifecycle({
      remote: {
        async resolveOrg() {
          return { username: 'inspection-io@example.com' };
        },
        async listLogs() {
          return [];
        },
        async readBody() {
          return '';
        }
      }
    });
    try {
      await fs.mkdir(stateDirectory, { recursive: true });
      await fs.writeFile(lockFile, 'legacy-owner-token', { flag: 'wx' });
      await fs.utimes(lockFile, new Date(0), new Date(0));
      fs.readFile = (async (...args: Parameters<typeof fs.readFile>) => {
        if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(lockFile)) {
          const error = new Error('inspection denied') as NodeJS.ErrnoException;
          error.code = 'EACCES';
          throw error;
        }
        return originalReadFile(...args);
      }) as typeof fs.readFile;
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'inspection-io@example.com' }),
        error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
      );
    } finally {
      fs.readFile = originalReadFile;
      lifecycle.dispose();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  await t.test('release', async () => {
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-lock-release-io-'));
    const lockFile = path.join(workspaceRoot, 'apexlogs', '.alv', 'sync-state.lock');
    const originalReadFile = fs.readFile;
    const lifecycle = createApexLogLifecycle({
      remote: {
        async resolveOrg() {
          return { username: 'release-io@example.com' };
        },
        async listLogs() {
          return [];
        },
        async readBody() {
          return '';
        }
      }
    });
    try {
      fs.readFile = (async (...args: Parameters<typeof fs.readFile>) => {
        if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(lockFile)) {
          const error = new Error('release denied') as NodeJS.ErrnoException;
          error.code = 'EACCES';
          throw error;
        }
        return originalReadFile(...args);
      }) as typeof fs.readFile;
      await assert.rejects(
        lifecycle.sync({ workspaceRoot, targetOrg: 'release-io@example.com' }),
        error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
      );
      assert.equal((await fs.lstat(lockFile)).isFile(), true);
    } finally {
      fs.readFile = originalReadFile;
      lifecycle.dispose();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });
});

test('Apex Log Lifecycle rolls back a checkpoint when cancellation arrives during commit', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-cancelled-checkpoint-'));
  const username = 'cancelled-checkpoint@example.com';
  const previousId = '07L000000000036AAA';
  const nextId = '07L000000000037AAA';
  let rows = [{ logId: previousId, startTime: '2026-07-19T12:00:00.000Z' }];
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return rows;
    },
    async readBody({ logId }) {
      return `body for ${logId}`;
    }
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    await lifecycle.sync({ workspaceRoot, targetOrg: username });
    rows = [
      { logId: nextId, startTime: '2026-07-20T12:00:00.000Z' },
      { logId: previousId, startTime: '2026-07-19T12:00:00.000Z' }
    ];
    const controller = new AbortController();

    await assert.rejects(
      lifecycle.sync(
        { workspaceRoot, targetOrg: username },
        {
          signal: controller.signal,
          observe: event => {
            if (event.operation === 'sync' && event.phase === 'completed') controller.abort();
          }
        }
      ),
      error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
    );

    const status = await lifecycle.status({ workspaceRoot, targetOrg: username });
    assert.equal(status.lastSyncedLogId, previousId);
    assert.equal(status.lastSyncedStartTime, '2026-07-19T12:00:00.000Z');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle translates org and body failures into stable error categories', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-errors-'));
  const logId = '07L000000000020AAA';
  const resolving = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        throw new Error('sf auth failed');
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        return '';
      }
    }
  });
  try {
    await assert.rejects(
      resolving.requireLocalPath({ workspaceRoot, targetOrg: 'missing', log: { logId } }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'org-resolution' &&
        error.context.operation === 'require-local-path'
    );
  } finally {
    resolving.dispose();
  }

  const acquiring = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username: 'errors@example.com' };
      },
      async listLogs() {
        return [];
      },
      async readBody() {
        throw new Error('tooling body failed');
      }
    }
  });
  try {
    await assert.rejects(
      acquiring.requireLocalPath({ workspaceRoot, targetOrg: 'errors', log: { logId } }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'remote-acquisition' &&
        error.context.operation === 'require-local-path'
    );
  } finally {
    acquiring.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle reads legacy org metadata and sync-state shapes', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-legacy-state-'));
  const username = 'legacy-state@example.com';
  const alias = 'legacy-state';
  const logId = '07L000000000023AAA';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const localPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'legacy state body', 'utf8');
  await fs.writeFile(
    path.join(orgRoot, 'org.json'),
    JSON.stringify({
      targetOrg: alias,
      safeTargetOrg: username,
      resolvedUsername: username,
      alias,
      updatedAt: '2026-07-20T12:00:00.000Z'
    }),
    'utf8'
  );
  const statePath = path.join(workspaceRoot, 'apexlogs', '.alv', 'sync-state.json');
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await fs.writeFile(
    statePath,
    JSON.stringify({
      version: 1,
      orgs: {
        [username]: {
          lastSyncStartedAt: '2026-07-20T11:59:00.000Z',
          lastSyncCompletedAt: '2026-07-20T12:00:00.000Z',
          lastSyncedLogId: logId,
          lastSyncedStartTime: '2026-07-20T11:58:00.000Z',
          downloadedCount: 2,
          cachedCount: 3
        }
      }
    }),
    'utf8'
  );

  const calls: string[] = [];
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(calls) });
  try {
    const file = await lifecycle.requireLocalPath({ workspaceRoot, targetOrg: alias, log: { logId } });
    const status = await lifecycle.status({ workspaceRoot, targetOrg: alias });

    assert.equal(file.localPath, localPath);
    assert.equal(file.resolvedUsername, username);
    assert.equal(status.resolvedUsername, username);
    assert.equal(status.hasState, true);
    assert.equal(status.lastSync.downloaded, 2);
    assert.equal(status.lastSync.existing, 3);
    assert.equal(status.lastSyncedLogId, logId);
    assert.deepEqual(calls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle counts canonical logs without requiring sync state', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-status-local-'));
  const logId = '07L000000000024AAA';
  const localPath = path.join(
    workspaceRoot,
    'apexlogs',
    'orgs',
    'local-only@example.com',
    'logs',
    '2026-07-20',
    `${logId}.log`
  );
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'local only', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    const status = await lifecycle.status({ workspaceRoot });
    assert.equal(status.localLogCount, 1);
    assert.equal(status.hasState, false);
    assert.equal(status.hasCheckpoint, false);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle status does not pick an org when no target is named', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-status-unnamed-'));
  const logIds: Record<string, string> = {
    'a@example.com': '07L000000000025AAA',
    'b@example.com': '07L000000000026AAA'
  };
  const remote: ApexLogRemote = {
    resolveOrg: async targetOrg => ({ username: targetOrg ?? assert.fail('the test names the org it syncs') }),
    listLogs: async ({ org }) => [{ logId: logIds[org.username]!, startTime: '2026-11-06T10:00:00.000Z' }],
    readBody: async () => 'log body'
  };
  const lifecycle = createApexLogLifecycle({ remote });

  try {
    await lifecycle.sync({ workspaceRoot, targetOrg: 'a@example.com' });
    const single = await lifecycle.status({ workspaceRoot });
    assert.equal(single.resolvedUsername, 'a@example.com', 'one org in the store is not a guess');

    await lifecycle.sync({ workspaceRoot, targetOrg: 'b@example.com' });
    await assert.rejects(
      lifecycle.status({ workspaceRoot }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'org-resolution' &&
        error.context.operation === 'status' &&
        /a@example\.com, b@example\.com/.test(error.message)
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle reports corrupt local state through a stable persistence error', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-corrupt-state-'));
  const statePath = path.join(workspaceRoot, 'apexlogs', '.alv', 'sync-state.json');
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await fs.writeFile(statePath, '{not-json', 'utf8');
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    await assert.rejects(
      lifecycle.status({ workspaceRoot }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        error.context.operation === 'status'
    );
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects linked shared-state directories without writing outside the workspace', async t => {
  for (const linkedComponent of ['apexlogs', '.alv'] as const) {
    await t.test(linkedComponent, async subtest => {
      const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), `alv-lifecycle-linked-${linkedComponent}-`));
      const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-external-state-'));
      const apexlogsRoot = path.join(workspaceRoot, 'apexlogs');
      const linkedPath = linkedComponent === 'apexlogs' ? apexlogsRoot : path.join(apexlogsRoot, '.alv');
      const lifecycle = createApexLogLifecycle({
        remote: {
          async resolveOrg() {
            return { username: 'linked-state@example.com' };
          },
          async listLogs() {
            return [];
          },
          async readBody() {
            return '';
          }
        }
      });

      try {
        if (linkedComponent === '.alv') await fs.mkdir(apexlogsRoot);
        try {
          await fs.symlink(externalRoot, linkedPath, process.platform === 'win32' ? 'junction' : 'dir');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EPERM') {
            subtest.skip('filesystem does not permit directory links');
            return;
          }
          throw error;
        }

        await assert.rejects(
          lifecycle.sync({ workspaceRoot, targetOrg: 'linked-state@example.com' }),
          error => error instanceof ApexLogLifecycleError && error.code === 'local-persistence'
        );
        assert.deepEqual(await fs.readdir(externalRoot), []);
      } finally {
        lifecycle.dispose();
        await fs.rm(workspaceRoot, { recursive: true, force: true });
        await fs.rm(externalRoot, { recursive: true, force: true });
      }
    });
  }
});

test('Apex Log Lifecycle translates local directory scan failures into a stable error', async () => {
  const workspaceRoot = path.join(os.tmpdir(), `invalid${String.fromCharCode(0)}path`);
  const logId = '07L000000000033AAA';
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote([]) });

  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: 'scan@example.com', log: { logId } }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        error.context.operation === 'require-local-path'
    );
  } finally {
    lifecycle.dispose();
  }
});

test('Apex Log Lifecycle finds an unknown-date log and materializes its day once the start time is known', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-unknown-date-'));
  const logId = '07L000000000061AAA';
  const username = 'unknown-date@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const unknownDatePath = path.join(orgRoot, 'logs', 'unknown-date', `${logId}.log`);
  const dayPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
  const startTime = '2026-07-20T08:00:00.000Z';
  const remoteCalls: string[] = [];
  await fs.mkdir(path.dirname(unknownDatePath), { recursive: true });
  await fs.writeFile(unknownDatePath, 'undated body', 'utf8');
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const undated = await lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } });
    assert.deepEqual(undated, {
      logId,
      resolvedUsername: username,
      source: 'local',
      persistence: 'existing',
      localPath: unknownDatePath
    });

    const dated = await lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId, startTime } });
    assert.deepEqual(dated, {
      logId,
      startTime,
      resolvedUsername: username,
      source: 'local',
      persistence: 'written',
      localPath: dayPath
    });
    assert.equal(await fs.readFile(dayPath, 'utf8'), 'undated body');
    assert.equal(await fs.readFile(unknownDatePath, 'utf8'), 'undated body');
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle finds a log stored under another day and materializes its start-time day', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-other-day-'));
  const logId = '07L000000000062AAA';
  const username = 'other-day@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const storedPath = path.join(orgRoot, 'logs', '2026-07-19', `${logId}.log`);
  const dayPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
  const startTime = '2026-07-20T00:30:00.000Z';
  const remoteCalls: string[] = [];
  await fs.mkdir(path.dirname(storedPath), { recursive: true });
  await fs.writeFile(storedPath, 'shifted body', 'utf8');
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.availableLocalPaths({
      workspaceRoot,
      targetOrg: username,
      logs: [{ logId, startTime }]
    });

    assert.deepEqual(result, {
      available: [
        { logId, startTime, resolvedUsername: username, source: 'local', persistence: 'written', localPath: dayPath }
      ],
      missing: [],
      failures: []
    });
    assert.equal(await fs.readFile(dayPath, 'utf8'), 'shifted body');
    assert.equal(await fs.readFile(storedPath, 'utf8'), 'shifted body');
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a non-file entry named like a log in another day before local-first resolution', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-non-file-log-'));
  const logId = '07L000000000064AAA';
  const username = 'non-file-log@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const notAFile = path.join(orgRoot, 'logs', '2026-07-21', `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(notAFile, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      error =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        (error.cause as Error).message === `Apex log state path must be a regular file: ${notAFile}`
    );
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a linked day directory before local-first resolution', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-day-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-linked-day-external-'));
  const logId = '07L000000000063AAA';
  const username = 'linked-day@example.com';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const linkedDay = path.join(orgRoot, 'logs', '2026-07-20');
  const externalDay = path.join(externalRoot, '2026-07-20');
  const externalLog = path.join(externalDay, `${logId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(externalDay, { recursive: true });
  await fs.writeFile(externalLog, 'must remain outside the lifecycle', 'utf8');
  await fs.mkdir(path.dirname(linkedDay), { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  try {
    await fs.symlink(externalDay, linkedDay, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const linkedDayRejected = (error: unknown): boolean =>
    error instanceof ApexLogLifecycleError &&
    error.code === 'local-persistence' &&
    (error.cause as Error).message === `Apex log directory must be a real directory: ${linkedDay}`;
  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({
        workspaceRoot,
        targetOrg: username,
        log: { logId, startTime: '2026-07-20T10:00:00.000Z' }
      }),
      linkedDayRejected
    );
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId } }),
      linkedDayRejected
    );
    await assert.rejects(
      lifecycle.availableLocalPaths({ workspaceRoot, targetOrg: username, logs: [{ logId }] }),
      linkedDayRejected
    );
    assert.deepEqual(remoteCalls, []);
    assert.equal(await fs.readFile(externalLog, 'utf8'), 'must remain outside the lifecycle');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle scoped local lookups ignore other orgs and report unsynced logs as missing', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-scoped-lookup-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-scoped-lookup-external-'));
  const username = 'scoped@example.com';
  const otherUsername = 'unsafe@example.com';
  const logId = '07L000000000064AAA';
  const missingId = '07L000000000065AAA';
  const startTime = '2026-07-20T10:00:00.000Z';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const canonicalPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
  const otherLogsRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', otherUsername, 'logs');
  const remoteCalls: string[] = [];

  await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
  await fs.writeFile(canonicalPath, 'scoped body', 'utf8');
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  await fs.mkdir(otherLogsRoot, { recursive: true });
  await fs.writeFile(
    path.join(otherLogsRoot, '..', 'org.json'),
    `${JSON.stringify({ version: 1, username: otherUsername })}\n`,
    'utf8'
  );
  try {
    await fs.symlink(
      externalRoot,
      path.join(otherLogsRoot, '2026-07-20'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    const result = await lifecycle.availableLocalPaths({
      workspaceRoot,
      targetOrg: username,
      logs: [
        { logId, startTime },
        { logId: missingId, startTime }
      ]
    });

    assert.deepEqual(result, {
      available: [
        {
          logId,
          startTime,
          resolvedUsername: username,
          source: 'local',
          persistence: 'existing',
          localPath: canonicalPath
        }
      ],
      missing: [{ logId: missingId, startTime }],
      failures: []
    });
    assert.deepEqual(remoteCalls, []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a day directory swapped for a link while a lookup is in flight', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-external-'));
  const username = 'swapped-day@example.com';
  const firstId = '07L000000000066AAA';
  const secondId = '07L000000000067AAA';
  const startTime = '2026-07-20T01:00:00.000Z';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const day = path.join(orgRoot, 'logs', '2026-07-20');
  const linkToExternal = `${day}.link`;
  const externalLog = path.join(externalRoot, `${secondId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(day, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  await fs.writeFile(path.join(day, `${firstId}.log`), 'inside the workspace', 'utf8');
  await fs.writeFile(externalLog, 'must remain outside the lifecycle', 'utf8');
  try {
    await fs.symlink(externalRoot, linkToExternal, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  // Another process swaps the verified day directory for the link right after the first log's file check.
  const target = fs as unknown as Record<'lstat', (...args: unknown[]) => Promise<unknown>>;
  const originalLstat = target.lstat;
  let swapped = false;
  target.lstat = async (...args: unknown[]) => {
    const stat = await originalLstat.apply(fs, args);
    if (!swapped && String(args[0]).endsWith(`${firstId}.log`)) {
      swapped = true;
      await fs.rename(day, `${day}.moved`);
      await fs.rename(linkToExternal, day);
    }
    return stat;
  };

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.availableLocalPaths({
        workspaceRoot,
        targetOrg: username,
        logs: [
          { logId: firstId, startTime },
          { logId: secondId, startTime }
        ]
      }),
      (error: unknown) =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        (error.cause as Error).message === `Apex log directory must be a real directory: ${day}`
    );
    assert.deepEqual(remoteCalls, []);
    assert.equal(await fs.readFile(externalLog, 'utf8'), 'must remain outside the lifecycle');
  } finally {
    target.lstat = originalLstat;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a day directory swapped for a link instead of accepting a miss on that day', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-miss-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-miss-external-'));
  const username = 'swapped-day-miss@example.com';
  const storedId = '07L000000000069AAA';
  const logId = '07L000000000070AAA';
  const startTime = '2026-07-20T01:00:00.000Z';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const day = path.join(orgRoot, 'logs', '2026-07-20');
  const linkToExternal = `${day}.link`;
  const remoteCalls: string[] = [];

  await fs.mkdir(day, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  await fs.writeFile(path.join(day, `${storedId}.log`), 'inside the workspace', 'utf8');
  try {
    await fs.symlink(externalRoot, linkToExternal, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        remoteCalls.push('resolveOrg');
        // Another process swaps the day directory this call already verified while the call waits on Salesforce.
        await fs.rename(day, `${day}.moved`);
        await fs.rename(linkToExternal, day);
        return { username };
      },
      async listLogs() {
        remoteCalls.push('listLogs');
        throw new Error('Salesforce must not be consulted');
      },
      async readBody() {
        remoteCalls.push('readBody');
        return 'must not be acquired';
      }
    }
  });
  try {
    await assert.rejects(
      lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId, startTime } }),
      (error: unknown) =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        (error.cause as Error).message === `Apex log directory must be a real directory: ${day}`
    );
    assert.deepEqual(remoteCalls, ['resolveOrg']);
    assert.deepEqual(await fs.readdir(externalRoot), []);
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle rejects a day directory swapped for a link instead of indexing it after a miss', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-index-'));
  const externalRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-swapped-day-index-external-'));
  const username = 'swapped-day-index@example.com';
  const firstId = '07L000000000071AAA';
  const secondId = '07L000000000072AAA';
  const externalId = '07L000000000073AAA';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const swappedDay = path.join(orgRoot, 'logs', '2026-07-20');
  const otherDay = path.join(orgRoot, 'logs', '2026-07-19');
  const linkToExternal = `${swappedDay}.link`;
  const externalLog = path.join(externalRoot, `${externalId}.log`);
  const remoteCalls: string[] = [];

  await fs.mkdir(swappedDay, { recursive: true });
  await fs.mkdir(otherDay, { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');
  await fs.writeFile(path.join(swappedDay, `${firstId}.log`), 'inside the workspace', 'utf8');
  await fs.writeFile(externalLog, 'must remain outside the lifecycle', 'utf8');
  try {
    await fs.symlink(externalRoot, linkToExternal, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('filesystem does not permit directory links');
      await fs.rm(workspaceRoot, { recursive: true, force: true });
      await fs.rm(externalRoot, { recursive: true, force: true });
      return;
    }
    throw error;
  }

  // Another process swaps the verified day directory for the link right after the second log misses on its own
  // day, so the day index is the next thing to look at the swapped directory.
  const target = fs as unknown as Record<'lstat', (...args: unknown[]) => Promise<unknown>>;
  const originalLstat = target.lstat;
  let swapped = false;
  target.lstat = async (...args: unknown[]) => {
    try {
      return await originalLstat.apply(fs, args);
    } finally {
      if (!swapped && String(args[0]).endsWith(`${secondId}.log`)) {
        swapped = true;
        await fs.rename(swappedDay, `${swappedDay}.moved`);
        await fs.rename(linkToExternal, swappedDay);
      }
    }
  };

  const lifecycle = createApexLogLifecycle({ remote: unavailableRemote(remoteCalls) });
  try {
    await assert.rejects(
      lifecycle.availableLocalPaths({
        workspaceRoot,
        targetOrg: username,
        logs: [
          { logId: firstId, startTime: '2026-07-20T01:00:00.000Z' },
          { logId: secondId, startTime: '2026-07-19T01:00:00.000Z' }
        ]
      }),
      (error: unknown) =>
        error instanceof ApexLogLifecycleError &&
        error.code === 'local-persistence' &&
        (error.cause as Error).message === `Apex log directory must be a real directory: ${swappedDay}`
    );
    assert.deepEqual(remoteCalls, []);
    assert.equal(await fs.readFile(externalLog, 'utf8'), 'must remain outside the lifecycle');
  } finally {
    target.lstat = originalLstat;
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
    await fs.rm(externalRoot, { recursive: true, force: true });
  }
});

test('Apex Log Lifecycle finds a log another call wrote while this call resolved the org', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-lifecycle-concurrent-write-'));
  const username = 'concurrent@example.com';
  const logId = '07L000000000068AAA';
  const startTime = '2026-07-20T10:00:00.000Z';
  const orgRoot = path.join(workspaceRoot, 'apexlogs', 'orgs', username);
  const dayPath = path.join(orgRoot, 'logs', '2026-07-20', `${logId}.log`);
  const remoteCalls: string[] = [];
  await fs.mkdir(path.join(orgRoot, 'logs', '2026-07-19'), { recursive: true });
  await fs.writeFile(path.join(orgRoot, 'org.json'), `${JSON.stringify({ version: 1, username })}\n`, 'utf8');

  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        remoteCalls.push('resolveOrg');
        // Stands in for a concurrent sync that materializes the same log while this call waits on Salesforce.
        await fs.mkdir(path.dirname(dayPath), { recursive: true });
        await fs.writeFile(dayPath, 'written by a concurrent sync', 'utf8');
        return { username };
      },
      async listLogs() {
        remoteCalls.push('listLogs');
        throw new Error('Salesforce must not be consulted');
      },
      async readBody() {
        remoteCalls.push('readBody');
        return 'downloaded again';
      }
    }
  });
  try {
    const file = await lifecycle.requireLocalPath({ workspaceRoot, targetOrg: username, log: { logId, startTime } });

    assert.deepEqual(file, {
      logId,
      startTime,
      resolvedUsername: username,
      source: 'local',
      persistence: 'existing',
      localPath: dayPath
    });
    assert.deepEqual(remoteCalls, ['resolveOrg']);
    assert.equal(await fs.readFile(dayPath, 'utf8'), 'written by a concurrent sync');
  } finally {
    lifecycle.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});
