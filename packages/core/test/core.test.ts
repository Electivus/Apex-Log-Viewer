import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { AlvError, ApexLogLifecycleError, createApexLogViewerCore, parseApexLogIds } from '../src/index.ts';
import type { ApexLogRemote } from '../src/logLifecycle.ts';
import type { LogSyncProgress } from '../src/index.ts';
import { awaitWithAbort, deleteApexLogIds, runLimited } from '../src/runtime.ts';
import { authSourceDouble } from './support/salesforceDouble.ts';

function unavailableApexLogRemote(): ApexLogRemote {
  return {
    async resolveOrg() {
      throw new Error('Salesforce is unavailable');
    },
    async listLogs() {
      throw new Error('Salesforce is unavailable');
    },
    async readBody() {
      throw new Error('Salesforce is unavailable');
    }
  };
}

test('sync exposes searchable paths and payload-free failures, then recovers incrementally', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-corpus '));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  const username = 'demo@example.com';
  const good = '07L000000000101AAA';
  const bad = '07L000000000102AAA';
  const reads: string[] = [];
  let fail = true;
  let offline = false;
  const core = createApexLogViewerCore({
    auth: authSourceDouble(),
    apexLogRemote: {
      async resolveOrg() {
        assert.equal(offline, false);
        return { username, alias: 'demo' };
      },
      async listLogs() {
        return [
          { logId: bad, startTime: '2026-09-21T10:02:00.000Z' },
          { logId: good, startTime: '2026-09-21T10:01:00.000Z' }
        ];
      },
      async readBody({ logId }) {
        reads.push(logId);
        if (fail && logId === bad) throw new Error('private upstream payload');
        return '12:00:00.0|USER_DEBUG|[1]|DEBUG|ORDER-4821';
      }
    }
  });
  t.after(() => core.dispose());
  const partial = await core.log.sync({ targetOrg: 'demo', workspaceRoot });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.checkpointAdvanced, false);
  assert.deepEqual(partial.failures, [{ logId: bad, code: 'remote-acquisition' }]);
  assert.doesNotMatch(JSON.stringify(partial), /private upstream/);
  assert.equal(partial.apexlogsRoot, path.join(workspaceRoot, 'apexlogs'));
  assert.equal(partial.orgLogsRoot, path.join(partial.apexlogsRoot, 'orgs', username, 'logs'));
  offline = true;
  const partialStatus = await core.log.status({ targetOrg: 'demo', workspaceRoot });
  assert.equal(partialStatus.failedCount, 1);
  assert.equal(partialStatus.orgLogsRoot, partial.orgLogsRoot);
  assert.equal(partialStatus.logCount, 1);
  offline = false;
  fail = false;
  const recovered = await core.log.sync({ targetOrg: 'demo', workspaceRoot });
  assert.equal(recovered.status, 'success');
  assert.deepEqual(recovered.failures, []);
  assert.equal(recovered.downloaded, 1);
  assert.equal(recovered.cached, 1);
  assert.equal(recovered.lastSyncedLogId, bad);
  const unchanged = await core.log.sync({ targetOrg: 'demo', workspaceRoot });
  assert.equal(unchanged.downloaded, 0);
  assert.deepEqual(reads.sort(), [bad, bad, good].sort());
  const ready = await core.log.status({ targetOrg: 'demo', workspaceRoot });
  assert.equal(ready.failedCount, 0);
  assert.equal(ready.logCount, 2);
});

test('status does not invent a canonical search directory for an unresolved local org', async t => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-no-org-'));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: unavailableApexLogRemote() });
  t.after(() => core.dispose());
  const result = await core.log.status({ targetOrg: 'unknown-alias', workspaceRoot });
  assert.equal(result.orgLogsRoot, undefined);
  assert.equal(result.failedCount, 0);
  assert.equal(result.logCount, 0);
});

test('core log resolve finds legacy cached paths without Salesforce auth', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-legacy-'));
  const logId = '07L000000000001AAA';
  const legacyPath = path.join(workspaceRoot, 'apexlogs', `demo@example.com_${logId}.log`);
  await fs.mkdir(path.dirname(legacyPath), { recursive: true });
  await fs.writeFile(legacyPath, 'legacy body');

  const core = createApexLogViewerCore({ auth: authSourceDouble() });
  const result = await core.log.resolve({ logId, targetOrg: 'demo@example.com', workspaceRoot });

  assert.equal(result.path, legacyPath);
  assert.equal(result.cached, true);
});

test('core triages locally cached logs without requiring the CLI plugin', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-triage-'));
  const logId = '07L000000000002AAA';
  const logPath = path.join(workspaceRoot, 'apexlogs', `demo@example.com_${logId}.log`);
  await fs.mkdir(path.dirname(logPath), { recursive: true });
  await fs.writeFile(logPath, '12:00:00.0|FATAL_ERROR|System.NullPointerException: boom');

  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: unavailableApexLogRemote() });
  const result = await core.log.triage({ logIds: [logId], username: 'demo@example.com', workspaceRoot });

  assert.equal(result[0]?.summary.hasErrors, true);
  assert.equal(result[0]?.summary.primaryReason, 'Fatal exception');
  await core.dispose();
});

test('core reports cancellation through its stable error and instrumentation contract', async () => {
  const events: Array<{ method: string; outcome: string }> = [];
  const controller = new AbortController();
  controller.abort();
  const core = createApexLogViewerCore({
    auth: authSourceDouble(),
    apexLogRemote: unavailableApexLogRemote(),
    instrumentation: { onCall: event => events.push({ method: event.method, outcome: event.outcome }) }
  });

  await assert.rejects(
    core.log.list({}, { signal: controller.signal }),
    error => error instanceof AlvError && error.code === 'ABORTED'
  );
  assert.deepEqual(events, [{ method: 'log.list', outcome: 'cancelled' }]);
});

test('core instruments the public Apex Log Lifecycle seam', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-instrumentation-'));
  const username = 'instrumented@example.com';
  const logId = '07L000000000009AAA';
  const localPath = path.join(workspaceRoot, 'apexlogs', `${username}_${logId}.log`);
  await fs.mkdir(path.dirname(localPath), { recursive: true });
  await fs.writeFile(localPath, 'instrumented body', 'utf8');
  const events: Array<{ method: string; outcome: string }> = [];
  const core = createApexLogViewerCore({
    auth: authSourceDouble(),
    apexLogRemote: unavailableApexLogRemote(),
    instrumentation: { onCall: event => events.push({ method: event.method, outcome: event.outcome }) }
  });

  try {
    const result = await core.logLifecycle.requireLocalPath({
      workspaceRoot,
      targetOrg: username,
      log: { logId }
    });

    assert.equal(result.localPath, localPath);
    assert.deepEqual(events, [{ method: 'log.lifecycle.requireLocalPath', outcome: 'ok' }]);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core lifecycle instrumentation preserves its stable cancellation error', async () => {
  const events: Array<{ method: string; outcome: string }> = [];
  const controller = new AbortController();
  controller.abort();
  const core = createApexLogViewerCore({
    auth: authSourceDouble(),
    instrumentation: { onCall: event => events.push({ method: event.method, outcome: event.outcome }) }
  });

  try {
    await assert.rejects(
      core.logLifecycle.status({ workspaceRoot: os.tmpdir() }, { signal: controller.signal }),
      error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
    );
    assert.deepEqual(events, [{ method: 'log.lifecycle.status', outcome: 'cancelled' }]);
  } finally {
    await core.dispose();
  }
});

test('core only parses Salesforce ApexLog ids', () => {
  assert.deepEqual(
    parseApexLogIds('07L000000000001, 001000000000001, invalid, 07L000000000001AAA, 07L000000000001AAA'),
    ['07L000000000001', '07L000000000001AAA']
  );
});

test('core aborts an in-flight stream-backed request', async () => {
  const controller = new AbortController();
  let resolvePending!: (value: string) => void;
  let destroyed = 0;
  const pending = Object.assign(
    new Promise<string>(resolve => {
      resolvePending = resolve;
    }),
    {
      stream: () => ({
        destroy: () => {
          destroyed += 1;
        }
      })
    }
  );

  const result = awaitWithAbort(pending, controller.signal);
  controller.abort();

  await assert.rejects(result, error => error instanceof AlvError && error.code === 'ABORTED');
  assert.equal(destroyed, 1);
  resolvePending('late result');
});

test('core stops scheduling bounded work after cancellation', async () => {
  const controller = new AbortController();
  const processed: number[] = [];
  let notifyStarted!: () => void;
  let releaseWorker!: () => void;
  const started = new Promise<void>(resolve => {
    notifyStarted = resolve;
  });
  const workerGate = new Promise<void>(resolve => {
    releaseWorker = resolve;
  });
  const work = runLimited(
    [1, 2, 3],
    1,
    async item => {
      processed.push(item);
      notifyStarted();
      await workerGate;
    },
    controller.signal
  );

  await started;
  controller.abort();
  releaseWorker();

  await assert.rejects(work, error => error instanceof AlvError && error.code === 'ABORTED');
  assert.deepEqual(processed, [1]);
});

test('core stops scheduling ApexLog deletion chunks after cancellation', async () => {
  const controller = new AbortController();
  const logIds = Array.from({ length: 401 }, (_, index) => `07L${String(index).padStart(15, '0')}`);
  let requestCount = 0;
  let destroyed = 0;
  let notifyStarted!: () => void;
  let releaseRequest!: (value: unknown[]) => void;
  const started = new Promise<void>(resolve => {
    notifyStarted = resolve;
  });
  const connection = {
    getApiVersion: () => '63.0',
    request: () => {
      requestCount += 1;
      notifyStarted();
      return Object.assign(
        new Promise<unknown[]>(resolve => {
          releaseRequest = resolve;
        }),
        {
          stream: () => ({
            destroy: () => {
              destroyed += 1;
            }
          })
        }
      );
    }
  };

  const deletion = deleteApexLogIds({ connection } as never, logIds, 1, controller.signal);
  await started;
  controller.abort();

  await assert.rejects(deletion, error => error instanceof AlvError && error.code === 'ABORTED');
  assert.equal(requestCount, 1, 'must not start later deletion chunks after cancellation');
  assert.equal(destroyed, 1, 'must abort the in-flight Salesforce request');
  releaseRequest([]);
});

test('log deletion rethrows a rejected session only until a chunk was deleted', async () => {
  const logIds = Array.from({ length: 201 }, (_, index) => `07L${String(index).padStart(12, '0')}AAA`);
  const sessionRejected = Object.assign(new Error('Session expired or invalid'), { errorCode: 'INVALID_SESSION_ID' });
  let requestCount = 0;
  const connection = {
    getApiVersion: () => '63.0',
    request: async () => {
      requestCount += 1;
      if (requestCount > 1) throw sessionRejected;
      return logIds.slice(0, 200).map(id => ({ id, success: true }));
    }
  };

  assert.deepEqual(await deleteApexLogIds({ connection } as never, logIds, 1), {
    deleted: 200,
    failed: 1,
    failedLogIds: ['07L000000000200AAA']
  });
  await assert.rejects(deleteApexLogIds({ connection } as never, logIds, 1), error => error === sessionRejected);
});

test('log deletion waits for a chunk still in flight when a concurrent chunk is rejected', async () => {
  const logIds = Array.from({ length: 201 }, (_, index) => `07L${String(index).padStart(12, '0')}AAA`);
  const sessionRejected = Object.assign(new Error('Session expired or invalid'), { errorCode: 'INVALID_SESSION_ID' });
  let releaseFirstChunk!: () => void;
  const firstChunkDeleted = new Promise<void>(resolve => {
    releaseFirstChunk = resolve;
  });
  let requestCount = 0;
  const connection = {
    getApiVersion: () => '63.0',
    request: async () => {
      requestCount += 1;
      if (requestCount === 2) throw sessionRejected;
      await firstChunkDeleted;
      return logIds.slice(0, 200).map(id => ({ id, success: true }));
    }
  };

  const deletion = deleteApexLogIds({ connection } as never, logIds, 2);
  await new Promise(resolve => setImmediate(resolve));
  releaseFirstChunk();

  assert.deepEqual(await deletion, {
    deleted: 200,
    failed: 1,
    failedLogIds: ['07L000000000200AAA']
  });
  assert.equal(requestCount, 2, 'each chunk is sent once');
});

test('core log read uses the shared Apex Log Lifecycle seam', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-read-'));
  const logId = '07L000000000017AAA';
  const username = 'core@example.com';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      throw new Error('listLogs is not used by log read');
    },
    async readBody() {
      return 'core lifecycle body';
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });

  try {
    const result = await core.log.read({ logId, targetOrg: username, workspaceRoot });
    assert.equal(result.body, 'core lifecycle body');
    assert.equal(result.path.endsWith(`${logId}.log`), true);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log sync preserves its public result while using the shared lifecycle', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-sync-'));
  const logId = '07L000000000018AAA';
  const username = 'sync-core@example.com';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [{ logId, startTime: '2026-07-20T13:00:00.000Z' }];
    },
    async readBody() {
      return 'sync core body';
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });

  try {
    const result = await core.log.sync({ targetOrg: username, workspaceRoot });
    assert.equal(result.status, 'success');
    assert.equal(result.targetOrg, username);
    assert.equal(result.downloaded, 1);
    assert.equal(result.cached, 0);
    assert.equal(result.failed, 0);
    assert.equal(result.checkpointAdvanced, true);
    assert.equal(result.lastSyncedLogId, logId);

    // Nothing new: the sync succeeds but leaves the checkpoint where it was.
    const again = await core.log.sync({ targetOrg: username, workspaceRoot });
    assert.equal(again.status, 'success');
    assert.equal(again.downloaded, 0);
    assert.equal(again.checkpointAdvanced, false);
    assert.equal(again.lastSyncedLogId, logId);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log sync reports the listing and each saved log through onProgress', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-sync-progress-'));
  const username = 'sync-progress@example.com';
  const logIds = ['07L000000000031AAA', '07L000000000032AAA', '07L000000000033AAA'];
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return logIds.map((logId, index) => ({ logId, startTime: `2026-07-20T13:0${index}:00.000Z` }));
    },
    async readBody({ logId }) {
      if (logId === logIds[1]) throw new Error('body unavailable');
      return `body of ${logId}`;
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });
  const events: LogSyncProgress[] = [];

  try {
    const result = await core.log.sync(
      { targetOrg: username, workspaceRoot, concurrency: 1 },
      { onProgress: progress => events.push(progress) }
    );
    assert.equal(result.downloaded, 2);
    assert.equal(result.failed, 1);
    assert.deepEqual(events, [
      { phase: 'listing', completed: 0 },
      { phase: 'saving', completed: 0, total: 3 },
      { phase: 'saving', completed: 1, total: 3 },
      { phase: 'saving', completed: 2, total: 3 },
      { phase: 'saving', completed: 3, total: 3 }
    ]);

    // A callback that throws does not fail the sync.
    const again = await core.log.sync(
      { targetOrg: username, workspaceRoot, forceFull: true },
      {
        onProgress: () => {
          throw new Error('listener failed');
        }
      }
    );
    assert.equal(again.cached, 2);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log sync progress does not count downloads that were cancelled', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-sync-cancel-progress-'));
  const username = 'sync-cancel-progress@example.com';
  const logIds = ['07L000000000034AAA', '07L000000000035AAA', '07L000000000036AAA'];
  const controller = new AbortController();
  let started = 0;
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return logIds.map((logId, index) => ({ logId, startTime: `2026-07-20T14:0${index}:00.000Z` }));
    },
    readBody(_request, signal) {
      started += 1;
      // Cancel once every download is in flight, before any body returns.
      if (started === logIds.length) queueMicrotask(() => controller.abort());
      return new Promise<string>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });
  const events: LogSyncProgress[] = [];

  try {
    await assert.rejects(
      core.log.sync(
        { targetOrg: username, workspaceRoot, concurrency: 3 },
        { signal: controller.signal, onProgress: progress => events.push(progress) }
      ),
      error => error instanceof AlvError && error.code === 'ABORTED'
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(started, 3);
    assert.deepEqual(
      events.filter(event => event.phase === 'saving'),
      [{ phase: 'saving', completed: 0, total: 3 }]
    );
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log status maps lifecycle state to the compatibility DTO', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-status-'));
  const logId = '07L000000000019AAA';
  const username = 'status-core@example.com';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [{ logId, startTime: '2026-07-20T13:30:00.000Z' }];
    },
    async readBody() {
      return 'status core body';
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });

  try {
    await core.log.sync({ targetOrg: username, workspaceRoot });
    const result = await core.log.status({ targetOrg: username, workspaceRoot });
    assert.equal(result.targetOrg, username);
    assert.equal(result.logCount, 1);
    assert.equal(result.hasState, true);
    assert.equal(result.downloadedCount, 1);
    assert.equal(result.cachedCount, 0);
    assert.equal(result.lastSyncedLogId, logId);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log status preserves state existence after a successful empty sync', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-empty-status-'));
  const username = 'empty-status@example.com';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      return [];
    },
    async readBody() {
      throw new Error('readBody is not used by an empty sync');
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });

  try {
    const sync = await core.log.sync({ targetOrg: username, workspaceRoot });
    assert.equal(sync.status, 'success');
    assert.equal(sync.lastSyncedLogId, undefined);

    const status = await core.log.status({ targetOrg: username, workspaceRoot });
    assert.equal(status.logCount, 0);
    assert.equal(status.hasState, true);
    assert.equal(status.lastSyncCompletedAt === undefined, false);
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});

test('core log triage preserves its DTO while using lifecycle acquisition', async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-core-lifecycle-triage-'));
  const logId = '07L000000000020AAA';
  const username = 'triage-core@example.com';
  const remote: ApexLogRemote = {
    async resolveOrg() {
      return { username };
    },
    async listLogs() {
      throw new Error('listLogs is not used by triage');
    },
    async readBody() {
      return '12:00:00.0|FATAL_ERROR|System.NullPointerException: lifecycle';
    }
  };
  const core = createApexLogViewerCore({ auth: authSourceDouble(), apexLogRemote: remote });

  try {
    const result = await core.log.triage({ username, logIds: [logId], workspaceRoot });
    assert.equal(result[0]?.logId, logId);
    assert.equal(result[0]?.summary.hasErrors, true);
    assert.equal(result[0]?.summary.primaryReason, 'Fatal exception');
  } finally {
    await core.dispose();
    await fs.rm(workspaceRoot, { recursive: true, force: true });
  }
});
