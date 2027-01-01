import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

import { findRelatedLogs, readStoredLogStart } from '../src/index.ts';

const ORG = 'dev@example.com';
const DAY = '2026-03-10';
const HEADER = '64.0 APEX_CODE,FINE;APEX_PROFILING,NONE;DB,INFO\n';

const idOf = (index: number): string => `07L${String(index).padStart(12, '0')}AAA`;

function head(clock: string, offset = 'GMT+00:00'): string {
  return `${HEADER}${clock} (1000)|USER_INFO|[EXTERNAL]|005000000000001|user@example.com|(GMT-08:00) Zone|${offset}\n${clock} (2000)|EXECUTION_STARTED\n`;
}

async function createStore(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-related-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folderOf = (day: string, org = ORG): string => path.join(root, 'apexlogs', 'orgs', org, 'logs', day);
  return {
    root,
    folderOf,
    async add(index: number, body: string, { day = DAY, org = ORG, sizeBytes = 0 } = {}): Promise<string> {
      const filePath = path.join(folderOf(day, org), `${idOf(index)}.log`);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, body);
      if (sizeBytes) await fs.truncate(filePath, sizeBytes);
      return filePath;
    }
  };
}

async function related(filePath: string) {
  const start = await readStoredLogStart(filePath);
  assert.ok(start, 'the opened log has a start');
  return findRelatedLogs(start);
}

const ids = (result: Awaited<ReturnType<typeof related>>): string[] => result.logs.map(log => log.logId);

test('a start is the clock of the user moved to UTC, on the UTC day of the folder', async t => {
  const store = await createStore(t);
  const cases: Array<[string, string, string]> = [
    ['12:00:00.3', 'GMT+00:00', '2026-03-10T12:00:00.003Z'],
    ['12:00:00.45', 'GMTZ', '2026-03-10T12:00:00.045Z'],
    ['09:30:15.123', 'GMT-03:00', '2026-03-10T12:30:15.123Z'],
    ['21:30:00.0', 'GMT-03:00', '2026-03-10T00:30:00.000Z'],
    ['05:00:00.0', 'GMT+05:30', '2026-03-10T23:30:00.000Z']
  ];
  for (const [index, [clock, offset, expected]] of cases.entries()) {
    const start = await readStoredLogStart(await store.add(index, head(clock, offset)));
    assert.equal(new Date(start?.startedAt ?? 0).toISOString(), expected, `${clock} ${offset}`);
  }
});

test('the start is found after the source of an anonymous execution and with Windows line ends', async t => {
  const store = await createStore(t);
  const source = `Execute Anonymous: ${'x'.repeat(80)}\n`.repeat(300);
  const body = head('12:00:00.0')
    .replace(HEADER, HEADER + source)
    .replaceAll('\n', '\r\n');

  const start = await readStoredLogStart(await store.add(1, body));

  assert.equal(start?.startedAt, Date.parse('2026-03-10T12:00:00Z'));
});

test('finds the logs within 10 minutes, the nearest first, whatever the time zone of each user', async t => {
  const store = await createStore(t);
  const opened = await store.add(0, head('12:00:00.0'));
  await store.add(1, head('12:10:00.0'));
  await store.add(2, head('11:55:00.0'));
  const nearest = await store.add(3, head('09:00:01.0', 'GMT-03:00'));
  await store.add(4, head('12:10:00.1'));
  await store.add(5, head('11:49:59.999'));

  const result = await related(opened);

  assert.deepEqual(ids(result), [idOf(3), idOf(2), idOf(1)]);
  assert.equal(result.omitted, 0);
  assert.deepEqual(result.logs[0], {
    logId: idOf(3),
    filePath: nearest,
    sizeBytes: (await fs.stat(nearest)).size,
    startedAt: Date.parse('2026-03-10T12:00:01Z')
  });
});

test('looks in the next and the previous day folder near midnight UTC', async t => {
  const store = await createStore(t);
  const late = await store.add(1, head('23:58:00.0'));
  const early = await store.add(2, head('00:02:00.0'), { day: '2026-03-11' });
  await store.add(3, head('00:02:00.0'));

  assert.deepEqual(ids(await related(late)), [idOf(2)]);
  assert.deepEqual(ids(await related(early)), [idOf(1)]);
});

test('reads at most 50 logs and counts the ones it leaves out', async t => {
  const store = await createStore(t);
  const opened = await store.add(0, head('12:00:00.0'));
  for (let index = 1; index <= 53; index++) {
    await store.add(index, head(`12:0${Math.floor(index / 60)}:${String(index % 60).padStart(2, '0')}.0`));
  }

  const result = await related(opened);

  assert.deepEqual(
    ids(result),
    Array.from({ length: 50 }, (_, index) => idOf(index + 1))
  );
  assert.equal(result.omitted, 3);
});

test('reads at most 60 MB in total, and a smaller log farther away can still fit', async t => {
  const store = await createStore(t);
  const mb = 1024 * 1024;
  const opened = await store.add(0, head('12:00:00.0'));
  await store.add(1, head('12:01:00.0'), { sizeBytes: 40 * mb });
  await store.add(2, head('12:02:00.0'), { sizeBytes: 20 * mb + 1 });
  await store.add(3, head('12:03:00.0'), { sizeBytes: 20 * mb });

  const result = await related(opened);

  assert.deepEqual(ids(result), [idOf(1), idOf(3)]);
  assert.equal(result.omitted, 1);
});

test('leaves out the logs of another org, logs that do not state a time zone, and files that are not logs', async t => {
  const store = await createStore(t);
  const opened = await store.add(0, head('12:00:00.0'));
  await store.add(1, head('12:00:01.0'), { org: 'other@example.com' });
  await store.add(2, `${HEADER}12:00:01.0 (1000)|EXECUTION_STARTED\n`);
  await store.add(3, head('12:00:01.0'), { day: 'unknown-date' });
  await fs.writeFile(path.join(store.folderOf(DAY), 'notes.log'), head('12:00:01.0'));
  await store.add(4, head('12:00:01.0'));

  assert.deepEqual(ids(await related(opened)), [idOf(4)]);
});

test('a log outside the canonical layout, or that does not state its time zone, has no start', async t => {
  const store = await createStore(t);
  const body = head('12:00:00.0');
  const legacy = path.join(store.root, 'apexlogs', `${ORG}_${idOf(1)}.log`);
  const elsewhere = path.join(store.root, `${idOf(2)}.log`);
  await store.add(0, body);
  await fs.writeFile(legacy, body);
  await fs.writeFile(elsewhere, body);
  const otherTree = path.join(store.root, 'apexlogs', 'archive', ORG, 'logs', DAY, `${idOf(5)}.log`);
  await fs.mkdir(path.dirname(otherTree), { recursive: true });
  await fs.writeFile(otherTree, body);

  for (const filePath of [
    legacy,
    elsewhere,
    otherTree,
    await store.add(3, body, { day: 'unknown-date' }),
    await store.add(4, `${HEADER}12:00:00.0 (1000)|EXECUTION_STARTED\n`)
  ]) {
    assert.equal(await readStoredLogStart(filePath), undefined, filePath);
  }
});

test('never follows a link out of the folder of the org', async t => {
  const store = await createStore(t);
  const opened = await store.add(0, head('23:58:00.0'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-outside-'));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  const secret = path.join(outside, `${idOf(1)}.log`);
  await fs.writeFile(secret, head('00:01:00.0'));
  await fs.symlink(outside, store.folderOf('2026-03-11'), 'junction');
  if (process.platform !== 'win32') {
    const elsewhere = path.join(outside, 'body');
    await fs.writeFile(elsewhere, head('23:59:00.0'));
    await fs.symlink(elsewhere, path.join(store.folderOf(DAY), `${idOf(2)}.log`));
  }

  assert.deepEqual(await related(opened), { logs: [], omitted: 0 });
  assert.equal(await readStoredLogStart(path.join(store.folderOf('2026-03-11'), `${idOf(1)}.log`)), undefined);
});
