import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApexLogLifecycle } from '../../../packages/core/lib/logLifecycle.js';

const username = 'sync@example.invalid';

function writer(rows, unavailable = []) {
  const listed = Promise.withResolvers();
  const release = Promise.withResolvers();
  const lifecycle = createApexLogLifecycle({
    remote: {
      async resolveOrg() {
        return { username };
      },
      async listLogs() {
        listed.resolve();
        await release.promise;
        return rows;
      },
      async readBody({ logId }) {
        if (unavailable.includes(logId)) throw new Error('Body unavailable');
        return `body of ${logId}`;
      }
    }
  });
  return { lifecycle, listed: listed.promise, release: release.resolve };
}

function catalog(ties) {
  // Within a timestamp IDs increase. Across timestamps they need not.
  const ids = [
    [2, 1, 0],
    [1, 2, 0],
    [2, 0, 1],
    [0, 1, 2]
  ][ties];
  let second = 0;
  return ids.map((id, i) => {
    if (i > 0 && !(ties & (1 << (i - 1)))) second++;
    return { logId: `07L00000000000${id}EAA`, startTime: `2026-01-01T00:00:0${second}.000Z` };
  });
}

async function check(ties, aFails, bFails, order) {
  const rows = catalog(ties); // seed, A, B in increasing (StartTime, Id) order
  const prefixes = [[rows[1], rows[0]], rows.toReversed()];
  const down = [
    aFails ? [rows[1].logId] : [],
    rows
      .slice(1)
      .filter((_, i) => bFails & (1 << i))
      .map(r => r.logId)
  ];
  const writers = prefixes.map((prefix, i) => writer(prefix, down[i]));
  const seed = writer([rows[0]]);
  const retry = writer(prefixes[1]);
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'alv-checkpoint-'));
  const scope = { workspaceRoot, targetOrg: username };
  const runs = [];
  try {
    seed.release();
    await seed.lifecycle.sync(scope);
    for (const w of writers) {
      const done = w.lifecycle.sync(scope);
      runs.push(done);
      await Promise.race([w.listed, done.then(() => assert.fail('sync did not list its catalog'))]);
    }

    const local = new Set([rows[0].logId]);
    const checkpoints = [];
    let newestCompletePrefix = 0;
    for (const i of order) {
      writers[i].release();
      await runs[i];
      for (const row of prefixes[i]) if (!down[i].includes(row.logId)) local.add(row.logId);
      if (prefixes[i].every(r => local.has(r.logId))) newestCompletePrefix = Math.max(newestCompletePrefix, i + 1);
      const status = await retry.lifecycle.status(scope);
      checkpoints.push({ actual: status.lastSyncedLogId, expected: rows[newestCompletePrefix].logId });
    }

    retry.release();
    await retry.lifecycle.sync(scope);
    const paths = await retry.lifecycle.availableLocalPaths({ ...scope, logs: rows });
    assert.deepEqual(paths.missing, [], 'healthy incremental retry skipped a body');
    assert.deepEqual(paths.failures, []);
    assert.deepEqual(paths.available.map(f => f.logId).sort(), rows.map(r => r.logId).sort());
    for (const file of paths.available) assert.equal(await readFile(file.localPath, 'utf8'), `body of ${file.logId}`);
    for (const { actual, expected } of checkpoints) assert.equal(actual, expected, 'wrong checkpoint after a writer');
    assert.equal((await retry.lifecycle.status(scope)).lastSyncedLogId, rows[2].logId, 'retry checkpoint');
  } finally {
    for (const w of writers) w.release();
    await Promise.allSettled(runs);
    for (const w of [seed, ...writers, retry]) w.lifecycle.dispose();
    await rm(workspaceRoot, { recursive: true, force: true });
  }
}

let checked = 0;
for (const order of [
  [0, 1],
  [1, 0]
]) {
  for (let ties = 0; ties < 4; ties++) {
    for (const aFails of [false, true]) {
      for (let bFails = 0; bFails < 4; bFails++) {
        try {
          await check(ties, aFails, bFails, order);
        } catch (error) {
          console.error('Counterexample:', { order: order.map(i => ['A', 'B'][i]), ties, aFails, bFails });
          throw error;
        }
        checked++;
      }
    }
  }
}
console.log(`PASS: ${checked} checkpoint histories`);
