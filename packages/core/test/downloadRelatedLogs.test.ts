import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  ApexLogLifecycleError,
  createApexLogLifecycle,
  findRelatedLogs,
  readStoredLogStart,
  type ApexLogLifecycleEvent,
  type RemoteApexLogRow
} from '../src/index.ts';
import { buildApexLogListSoql } from '../src/runtime.ts';

const USERNAME = 'dev@example.com';
const MB = 1024 * 1024;
const OPENED = 0;

const idOf = (index: number): string => `07L${String(index).padStart(12, '0')}AAA`;
const bodyOf = (clock: string): string =>
  `64.0 APEX_CODE,FINE\n${clock}.0 (1)|USER_INFO|[EXTERNAL]|005000000000001|user@example.com|(GMT+00:00) Zone|GMT+00:00\n`;

type OrgLog = { index: number; clock: string; day?: string; sizeBytes?: number };

async function setUp(
  t: TestContext,
  orgLogs: readonly OrgLog[],
  { openedClock = '12:00:00', username = USERNAME } = {}
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-download-related-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const orgFolder = path.join(root, 'apexlogs', 'orgs', username);
  const pathOf = (index: number, day = '2026-03-10'): string => path.join(orgFolder, 'logs', day, `${idOf(index)}.log`);
  const store = async (index: number, clock: string, day?: string): Promise<string> => {
    await fs.mkdir(path.dirname(pathOf(index, day)), { recursive: true });
    await fs.writeFile(pathOf(index, day), bodyOf(clock));
    return pathOf(index, day);
  };

  const bodies = new Map(orgLogs.map(log => [idOf(log.index), bodyOf(log.clock)]));
  const rows = orgLogs
    .map(({ index, clock, day = '2026-03-10', sizeBytes }) => ({
      logId: idOf(index),
      startTime: `${day}T${clock}.000+0000`,
      logLength: sizeBytes ?? 100
    }))
    .sort((a, b) => b.startTime.localeCompare(a.startTime) || b.logId.localeCompare(a.logId));
  const askedOrgs: unknown[] = [];
  const read: string[] = [];
  const pages: number[] = [];
  const remote = {
    resolveOrg: async (targetOrg: string | undefined) => {
      askedOrgs.push(targetOrg);
      return { username };
    },
    listLogs: async ({ limit, cursor, startedBetween }: Parameters<Remote['listLogs']>[0]) => {
      assert.ok(startedBetween, 'the org is asked for the window only');
      const page = rows
        .filter(row => {
          const startedAt = Date.parse(row.startTime);
          return startedAt >= startedBetween.from && startedAt <= startedBetween.to;
        })
        .filter(
          row =>
            !cursor ||
            row.startTime < cursor.beforeStartTime ||
            (row.startTime === cursor.beforeStartTime && row.logId < cursor.beforeId)
        )
        .slice(0, limit);
      pages.push(page.length);
      return page as RemoteApexLogRow[];
    },
    readBody: async ({ logId }: { logId: string }, _signal?: AbortSignal) => {
      read.push(logId);
      return bodies.get(logId)!;
    }
  } satisfies Remote;
  const lifecycle = createApexLogLifecycle({ remote });
  t.after(() => lifecycle.dispose());

  const opened = await readStoredLogStart(await store(OPENED, openedClock));
  assert.ok(opened);
  return { lifecycle, remote, opened, orgFolder, pathOf, store, askedOrgs, read, pages };
}

type Remote = Parameters<typeof createApexLogLifecycle>[0]['remote'];

const indexes = (ids: Iterable<string>): number[] => [...ids].map(id => Number(id.slice(3, 15)));

test('downloads the missing logs of the same 10 minutes, and the finder then reads them', async t => {
  const h = await setUp(t, [
    { index: OPENED, clock: '12:00:00' },
    { index: 1, clock: '12:10:00' },
    { index: 2, clock: '11:50:00' },
    { index: 3, clock: '12:00:30' },
    { index: 4, clock: '12:10:01' },
    { index: 5, clock: '11:49:59' }
  ]);

  const result = await h.lifecycle.downloadRelated({ opened: h.opened, concurrency: 1 });

  assert.deepEqual(result, { downloaded: 3, omitted: 0, failures: [] });
  assert.deepEqual(indexes(h.read), [3, 1, 2], 'the nearest first');
  assert.deepEqual(indexes((await findRelatedLogs(h.opened)).logs.map(log => log.logId)), [3, 1, 2]);
});

test('stores a log that ran after midnight UTC on its own day', async t => {
  const h = await setUp(t, [{ index: 1, clock: '00:03:00', day: '2026-03-11' }], { openedClock: '23:58:00' });

  await h.lifecycle.downloadRelated({ opened: h.opened });

  assert.equal(await fs.readFile(h.pathOf(1, '2026-03-11'), 'utf8'), bodyOf('00:03:00'));
  assert.deepEqual(indexes((await findRelatedLogs(h.opened)).logs.map(log => log.logId)), [1]);
});

test('does not download a log that is here, and brings one from unknown-date to its day', async t => {
  const h = await setUp(t, [
    { index: 1, clock: '12:01:00' },
    { index: 2, clock: '12:02:00' },
    { index: 3, clock: '12:03:00' }
  ]);
  await h.store(1, '12:01:00');
  await h.store(2, '12:02:00', 'unknown-date');

  const result = await h.lifecycle.downloadRelated({ opened: h.opened });

  assert.deepEqual(result, { downloaded: 1, omitted: 0, failures: [] });
  assert.deepEqual(indexes(h.read), [3]);
  assert.deepEqual(indexes((await findRelatedLogs(h.opened)).logs.map(log => log.logId)), [1, 2, 3]);
});

test('keeps to 50 logs besides the opened one, stored ones included, and counts only the missing ones it leaves out', async t => {
  const h = await setUp(
    t,
    Array.from({ length: 55 }, (_, index) => ({ index, clock: `12:00:${String(index).padStart(2, '0')}` }))
  );
  await h.store(1, '12:00:01');
  await h.store(54, '12:00:54');

  const result = await h.lifecycle.downloadRelated({ opened: h.opened });

  assert.deepEqual(result, { downloaded: 49, omitted: 3, failures: [] });
  assert.equal(Math.max(...indexes(h.read)), 50);
  assert.equal((await findRelatedLogs(h.opened)).omitted, 1, 'the finder counts the stored one that is left out');
});

test('decides by the size in the list, before it downloads', async t => {
  const h = await setUp(t, [
    { index: 1, clock: '12:01:00', sizeBytes: 40 * MB },
    { index: 2, clock: '12:02:00', sizeBytes: 20 * MB + 1 },
    { index: 3, clock: '12:03:00', sizeBytes: 20 * MB }
  ]);

  const result = await h.lifecycle.downloadRelated({ opened: h.opened });

  assert.deepEqual(result, { downloaded: 2, omitted: 1, failures: [] });
  assert.deepEqual(indexes(h.read).sort(), [1, 3]);
});

test('reads every page of a busy window', async t => {
  const h = await setUp(
    t,
    Array.from({ length: 450 }, (_, index) => ({
      index: index + 1,
      clock: `12:0${Math.floor(index / 60)}:${String(index % 60).padStart(2, '0')}`
    }))
  );

  const result = await h.lifecycle.downloadRelated({ opened: h.opened });

  assert.deepEqual(h.pages, [200, 200, 50]);
  assert.deepEqual(result, { downloaded: 50, omitted: 400, failures: [] });
});

test('asks the org that the store folder names', async t => {
  const h = await setUp(t, [], { username: 'dev@example.com' });
  await h.lifecycle.downloadRelated({ opened: h.opened });
  await fs.writeFile(path.join(h.orgFolder, 'org.json'), JSON.stringify({ version: 1, username: 'DEV@example.com' }));
  await assert.doesNotReject(h.lifecycle.downloadRelated({ opened: h.opened }));

  assert.deepEqual(h.askedOrgs, [USERNAME, 'DEV@example.com']);
});

test('downloads nothing when the CLI answers with another org', async t => {
  const h = await setUp(t, [{ index: 1, clock: '12:01:00' }]);
  h.remote.resolveOrg = async () => ({ username: 'other@example.com' });

  await assert.rejects(
    h.lifecycle.downloadRelated({ opened: h.opened }),
    error => error instanceof ApexLogLifecycleError && error.code === 'org-resolution'
  );
  assert.deepEqual([h.pages, h.read], [[], []]);
});

test('reports a log that failed and keeps the others', async t => {
  const h = await setUp(t, [
    { index: 1, clock: '12:01:00' },
    { index: 2, clock: '12:02:00' }
  ]);
  const readBody = h.remote.readBody;
  h.remote.readBody = async request => {
    if (request.logId === idOf(1)) throw new Error('gone');
    return readBody(request);
  };
  const progress: Array<[number | undefined, number | undefined]> = [];
  const observe = (event: ApexLogLifecycleEvent): void => {
    if (event.operation === 'download-related' && event.phase === 'materializing') {
      progress.push([event.completed, event.total]);
    }
  };

  const result = await h.lifecycle.downloadRelated({ opened: h.opened }, { observe });

  assert.equal(result.downloaded, 1);
  assert.deepEqual(
    result.failures.map(({ logId, error }) => [logId, error.code]),
    [[idOf(1), 'remote-acquisition']]
  );
  assert.deepEqual(progress, [
    [0, 2],
    [1, 2],
    [2, 2]
  ]);
});

test('a cancel stops the download and keeps what was saved', async t => {
  const h = await setUp(t, [
    { index: 1, clock: '12:01:00' },
    { index: 2, clock: '12:02:00' },
    { index: 3, clock: '12:03:00' }
  ]);
  const controller = new AbortController();
  const readBody = h.remote.readBody;
  h.remote.readBody = async (request, signal?: AbortSignal) => {
    if (request.logId === idOf(2)) {
      await Promise.resolve();
      controller.abort();
      signal?.throwIfAborted();
    }
    return readBody(request);
  };

  await assert.rejects(
    h.lifecycle.downloadRelated({ opened: h.opened, concurrency: 1 }, { signal: controller.signal }),
    error => error instanceof ApexLogLifecycleError && error.code === 'cancelled'
  );

  assert.ok(!h.read.includes(idOf(3)));
  assert.equal(await fs.readFile(h.pathOf(1), 'utf8'), bodyOf('12:01:00'));
});

test('a list that fails says so', async t => {
  const h = await setUp(t, []);
  h.remote.listLogs = async () => {
    throw new Error('offline');
  };

  await assert.rejects(
    h.lifecycle.downloadRelated({ opened: h.opened }),
    error => error instanceof ApexLogLifecycleError && error.code === 'remote-acquisition'
  );
});

test('the query filters by start time, also after the first page', () => {
  const startedBetween = { from: Date.parse('2026-03-10T11:50:00Z'), to: Date.parse('2026-03-10T12:10:00.5Z') };
  const window = 'StartTime >= 2026-03-10T11:50:00.000Z AND StartTime <= 2026-03-10T12:10:00.500Z';
  const first = buildApexLogListSoql({ limit: 200, offset: 0, startedBetween });
  const next = buildApexLogListSoql({
    limit: 200,
    offset: 0,
    startedBetween,
    cursor: { beforeStartTime: '2026-03-10T12:00:00.000+0000', beforeId: idOf(1) }
  });

  assert.ok(first.includes(` FROM ApexLog WHERE ${window} ORDER BY StartTime DESC, Id DESC LIMIT 200`), first);
  assert.ok(
    next.includes(
      ` WHERE ${window} AND (StartTime < 2026-03-10T12:00:00.000Z OR (StartTime = 2026-03-10T12:00:00.000Z AND Id < '${idOf(1)}')) ORDER BY `
    ),
    next
  );
});
