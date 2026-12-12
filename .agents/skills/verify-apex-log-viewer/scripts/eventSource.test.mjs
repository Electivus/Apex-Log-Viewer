#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_OBJECT, mapEventSource } from '../steps/lib/events.mjs';

test('reusing the event mapping leaves sfdx-project.json untouched until the source changes', async t => {
  const workspacePath = await mkdtemp(path.join(tmpdir(), 'alv-event-source-'));
  t.after(() => rm(workspacePath, { recursive: true, force: true }));
  const file = path.join(workspacePath, 'sfdx-project.json');
  await writeFile(file, '{}');
  const session = { workspacePath };
  await mapEventSource(session, DEFAULT_OBJECT);
  await utimes(file, 1, 1);
  const before = await stat(file);

  await mapEventSource(session, DEFAULT_OBJECT);
  assert.equal((await stat(file)).mtimeMs, before.mtimeMs);

  await mapEventSource(session, 'ALV_Test_Log__e');
  const project = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(project.plugins.electivus.customLogs.sources[0].event.object, 'ALV_Test_Log__e');
});
