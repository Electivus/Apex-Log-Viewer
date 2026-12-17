import type { SpawnOptions } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mock } from 'node:test';

import { core } from '../../src/core.ts';
import { windowsProcessSystem } from '../../src/windowsLogSystem.ts';

export function waitForFile(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(8_000);
    const watcher = watch(path.dirname(file), { signal }, check);
    watcher.once('error', reject);
    signal.addEventListener('abort', () => reject(new Error('Expected file was not written: ' + file)), { once: true });
    check();

    function check() {
      if (!existsSync(file)) return;
      watcher.close();
      resolve();
    }
  });
}

export function withWorkerPreload(args: readonly string[]): string[] {
  return ['--import', import.meta.resolve('tsx'), '--import', import.meta.url, ...args];
}

if (process.argv[2] === 'login') {
  const spawn = windowsProcessSystem.spawn;
  mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) =>
    spawn(file, withWorkerPreload(args), options)
  );
}

if (process.argv[2] === 'run') {
  const spawn = windowsProcessSystem.spawn;
  mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    if (path.basename(file) !== 'reg.exe' || args[0] !== 'query') throw new Error('Unexpected worker process');
    const snapshot = path.join(process.env.LOCALAPPDATA ?? '', '..', 'run-values');
    return spawn(
      process.execPath,
      ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]))', snapshot],
      options
    );
  });
  core.org.resolve = async params => ({
    requested: params?.targetOrg ?? '',
    username: 'pinned@example.invalid',
    source: 'username'
  });
  core.customLog.capture = async (params, { signal, onUpdate } = {}) => {
    const cwd = process.cwd();
    const trace = path.join(cwd, 'worker-calls');
    const store = { state: 'notCaptured', eventsRoot: path.join(cwd, 'apexlogs'), retentionDays: 30 } as const;
    const abort = new Promise<void>(resolve => {
      if (signal?.aborted) resolve();
      else signal?.addEventListener('abort', () => resolve(), { once: true });
    });
    onUpdate?.({
      capture: { state: 'live' },
      store,
      rows: [{ id: 'id', time: '2026-12-12T00:00:00Z', title: 'do not repeat this row', extra: {} }],
      payloadFields: []
    });
    const { USERPROFILE, NODE_EXTRA_CA_CERTS } = process.env;
    await appendFile(trace, JSON.stringify({ params, env: { USERPROFILE, NODE_EXTRA_CA_CERTS } }) + '\n');
    await writeFile(path.join(cwd, 'worker-started'), '');
    const budget = existsSync(path.join(cwd, 'budget'));
    if (!budget) {
      await abort;
      const release = waitForFile(path.join(cwd, 'release-worker'));
      await writeFile(path.join(cwd, 'cleanup-requested'), '');
      await release;
      await writeFile(path.join(cwd, 'cleanup-finished'), '');
    }
    return {
      outcome: budget ? 'budget' : 'aborted',
      source: { id: params.source ?? '', label: 'App events', shape: 'events' },
      delivered: 1,
      stored: 1,
      newGaps: [],
      store
    };
  };
}
