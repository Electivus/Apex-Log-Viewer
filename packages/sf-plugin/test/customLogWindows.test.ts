import assert from 'node:assert/strict';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { CustomLogSourceInfo } from '@alv/core/contracts';
import { Config } from '@oclif/core';

import Start from '../src/commands/electivus/custom-log/service/start.ts';
import Status from '../src/commands/electivus/custom-log/service/status.ts';
import Stop from '../src/commands/electivus/custom-log/service/stop.ts';
import { core } from '../src/core.ts';
import { serviceSystem, type ServiceResult } from '../src/customLogService.ts';
import { askWorker, bind, endpoint, runWindowsWorker, windowsProcessSystem } from '../src/windowsLogProcess.ts';
import { windowsServiceSystem } from '../src/windowsLogService.ts';
import { withStreams } from './support/streams.ts';
import { waitForFile, withWorkerPreload } from './support/windowsWorker.ts';

const config = await Config.load({ root: fileURLToPath(new URL('..', import.meta.url)) });
const source = 'app & "events"';
const username = 'pinned@example.invalid';
const argv = ['-o', 'dev', '--source', source, '--json'];
const realSpawn = windowsProcessSystem.spawn;
const worker = fileURLToPath(new URL('../src/windowsLogWorker.ts', import.meta.url));

function windows(result: ServiceResult) {
  assert.ok('startupPath' in result);
  return result;
}

const start = (args = argv) => new Start([...args, '--yes'], config).run().then(windows);
const status = (args = argv) => new Status(args, config).run().then(windows);
const stop = (args = argv) => new Stop(args, config).run().then(windows);

const ready: CustomLogSourceInfo = {
  id: source,
  label: 'App events',
  state: 'ready',
  origin: 'config',
  shape: 'events',
  objects: { event: 'Application_Log__e' },
  hiddenFields: [],
  unmappedLevels: [],
  capabilities: { levelFilter: false, userFilter: false, apexLogLink: false },
  payload: {}
};

async function exited(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
  child.ref();
  const result: unknown[] = await once(child, 'exit');
  return result[0];
}

async function world(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'alv win '));
  const project = path.join(root, "project & O'Brien 日本語");
  const localAppData = path.join(root, "user data & João's");
  const startup = path.join(root, "Redirected & O'Brien 日本語");
  const nested = path.join(project, 'src');
  await mkdir(nested, { recursive: true });
  await mkdir(startup);
  await writeFile(path.join(project, 'sfdx-project.json'), '{"packageDirectories":[{"path":"src","default":true}]}');

  const children: ChildProcess[] = [];
  t.after(async () => {
    await writeFile(path.join(project, 'release-worker'), '');
    await stop().catch(() => {});
    await Promise.all(children.map(exited));
    await rm(root, { force: true, recursive: true });
    process.exitCode = undefined;
  });

  const loginEnv = { TMPDIR: tmpdir(), SystemRoot: process.env.SystemRoot };
  t.mock.property(process, 'env', { ...loginEnv });
  t.mock.method(serviceSystem, 'platform', () => 'win32');
  t.mock.method(serviceSystem, 'cwd', () => nested);
  t.mock.method(serviceSystem, 'authHome', () => root);
  t.mock.method(serviceSystem, 'accountHome', () => root);
  t.mock.method(windowsServiceSystem, 'dataHome', () => localAppData);
  t.mock.method(windowsServiceSystem, 'workerPath', () => worker);
  const fault = { shortcut: false, powershell: false };
  const ps = t.mock.method(windowsServiceSystem, 'powershell', async (_args: string[], env: NodeJS.ProcessEnv) => {
    if (fault.powershell) throw new Error('PowerShell is blocked.');
    if (env.ALV_LINK) {
      await writeFile(env.ALV_LINK, JSON.stringify(env));
      if (fault.shortcut) throw new Error('COM access denied.');
      return '';
    }
    return startup;
  });
  const boot = t.mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    const child = realSpawn(file, withWorkerPreload(args), options);
    if (file === process.execPath) children.push(child);
    return child;
  });
  const resolve = t.mock.method(core.org, 'resolve', async () => ({ requested: 'dev', username, source: 'alias' }));
  const sources = t.mock.method(core.customLog, 'sources', async () => ({ sources: [ready], issues: [] }));
  return {
    root,
    nested,
    project: await realpath(project),
    startup,
    boot,
    children,
    ps,
    resolve,
    sources,
    fault,
    loginEnv
  };
}

test('Windows writes a Startup shortcut, scopes the worker environment, and waits for offline cleanup', async t => {
  const w = await world(t);
  Object.assign(process.env, {
    HTTPS_PROXY: 'https://corp.example:8888',
    NO_PROXY: 'intranet.example,*.internal',
    NODE_EXTRA_CA_CERTS: './Trust & root.pem',
    NODE_OPTIONS: '--inspect',
    NODE_TLS_REJECT_UNAUTHORIZED: '0',
    SF_ACCESS_TOKEN: 'not-for-login-1748'
  });

  const result = await start();
  assert.equal(result.state, 'running');
  assert.equal(result.pid, w.children[0]?.pid);
  assert.equal(result.installed, true);
  assert.equal(result.projectRoot, w.project);
  assert.equal(path.dirname(result.startupPath), w.startup);
  assert.ok(!('plistPath' in result));
  assert.deepEqual(w.resolve.mock.calls[0]?.arguments, [{ targetOrg: 'dev' }]);
  assert.deepEqual(w.sources.mock.calls[0]?.arguments, [{ targetOrg: username, projectDir: w.project }]);

  const shortcut = JSON.parse(await readFile(result.startupPath, 'utf8'));
  assert.equal(shortcut.ALV_NODE, process.execPath);
  assert.equal(shortcut.ALV_WORKDIR, path.dirname(process.execPath));
  assert.match(
    shortcut.ALV_ARGUMENTS,
    /^"[^"]+windowsLogWorker.ts" "login" "[^"]+user data & João[^"]+\.json" "[a-f0-9]{32}"$/
  );
  const scriptArgs = w.ps.mock.calls.find(c => c.arguments[1]?.ALV_LINK)?.arguments[0] ?? [];
  assert.deepEqual(scriptArgs.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.match(scriptArgs[3] ?? '', /CreateShortcut\(\$env:ALV_LINK\)/);
  assert.doesNotMatch(scriptArgs.join(' '), /João|ExecutionPolicy|--inspect|not-for-login-1748/);
  assert.match(w.ps.mock.calls[0]?.arguments[0].join(' ') ?? '', /GetFolderPath\('Startup'\)/);

  const launch = w.boot.mock.calls[0]?.arguments[2];
  assert.equal(launch?.detached, true);
  assert.equal(launch?.windowsHide, true);
  assert.match(JSON.stringify(launch?.env), /corp\.example/);
  assert.doesNotMatch(JSON.stringify(launch?.env), /not-for-login-1748|--inspect|NODE_TLS_REJECT/);
  const trace = path.join(w.project, 'worker-calls');
  await waitForFile(path.join(w.project, 'worker-started'));
  const saved = JSON.parse(await readFile(trace, 'utf8'));
  assert.deepEqual(saved.params, { targetOrg: username, projectDir: w.project, source, follow: true });
  assert.equal(saved.env.USERPROFILE, w.root);
  assert.equal(saved.env.NODE_EXTRA_CA_CERTS, path.join(w.nested, 'Trust & root.pem'));
  assert.match(await readFile(result.logPath, 'utf8'), /Live\. Receiving events published from now on/);

  assert.deepEqual(await start(), result);
  const loginArgs = [...String(shortcut.ALV_ARGUMENTS).matchAll(/"([^"]*)"/g)].map(match => match[1] ?? '');
  assert.ok(loginArgs[2]);
  const definition = await readFile(loginArgs[2], 'utf8');
  assert.match(definition, /corp\.example/);
  assert.doesNotMatch(definition, /not-for-login-1748|--inspect|NODE_TLS_REJECT/);
  const login = realSpawn(process.execPath, withWorkerPreload(loginArgs), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(login), 0);
  assert.equal((await readFile(trace, 'utf8')).trim().split('\n').length, 1);

  await assert.rejects(new Start(argv, config).run(), /yes/);
  assert.equal((await status(['-o', 'Dev', '--source', source, '--json'])).state, 'absent');
  assert.equal((await status(['-o', 'dev', '--source', 'another source', '--json'])).state, 'absent');
  const { out } = await withStreams(() => new Status(argv, config)._run());
  assert.deepEqual(JSON.parse(out), { status: 0, result, warnings: [] });

  w.fault.powershell = true;
  t.mock.method(core.org, 'resolve', () => assert.fail('Offline commands do not resolve Salesforce auth.'));
  t.mock.method(core.customLog, 'sources', () => assert.fail('Offline commands do not read the source catalog.'));
  const events = path.join(w.project, 'apexlogs');
  await mkdir(events);
  const savedEvent = path.join(events, 'record');
  await writeFile(savedEvent, 'stored event');

  const stopping = stop();
  const cleanup = path.join(w.project, 'cleanup-requested');
  await waitForFile(cleanup);
  const stoppingState = await status();
  assert.equal(stoppingState.state, 'running');
  assert.equal(stoppingState.installed, false);
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.equal((await stopping).state, 'absent');
  await readFile(path.join(w.project, 'cleanup-finished'));
  await assert.rejects(readFile(result.startupPath), { code: 'ENOENT' });
  assert.equal(await readFile(savedEvent, 'utf8'), 'stored event');
  assert.doesNotMatch(await readFile(result.logPath, 'utf8'), /do not repeat this row/);
  assert.equal(w.resolve.mock.callCount(), 1);
  w.fault.powershell = false;
  assert.equal((await stop()).state, 'absent');

  const stale = realSpawn(process.execPath, withWorkerPreload(loginArgs), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(stale), 0);
  assert.equal((await readFile(trace, 'utf8')).trim().split('\n').length, 1);
});

test('a delayed Windows worker cannot capture through a replacement shortcut', async t => {
  const w = await world(t);
  await writeFile(path.join(w.project, 'budget'), '');
  const installed = await start();
  assert.ok(w.children[0]);
  await exited(w.children[0]);
  const link = JSON.parse(await readFile(installed.startupPath, 'utf8'));
  const [, , file, id] = [...String(link.ALV_ARGUMENTS).matchAll(/"([^"]*)"/g)].map(match => match[1]);
  assert.ok(file && id);
  t.mock.method(
    windowsProcessSystem,
    'shortcutExists',
    async () => {
      const next = { ...JSON.parse(await readFile(file, 'utf8')), id: 'a'.repeat(32) };
      await writeFile(file, JSON.stringify(next));
      await writeFile(installed.startupPath, 'another installation');
      return true;
    },
    { times: 1 }
  );
  const outcomes: string[] = [];
  await runWindowsWorker(
    file,
    id,
    async () => assert.fail('old installation captured'),
    value => outcomes.push(value)
  );
  assert.deepEqual(outcomes, ['unregistered']);
});

test('only status can recheck the endpoint when the worker exits with a connection queued', async () => {
  const id = randomBytes(16).toString('hex');
  const worker = createServer();
  await bind(worker, endpoint(id));
  const pendingStatus = askWorker(id, 'status');
  worker.close();
  assert.equal(await pendingStatus, undefined);

  await bind(worker, endpoint(id));
  const pendingStop = askWorker(id, 'stop');
  worker.close();
  await assert.rejects(pendingStop, /Could not contact/);
});

test('a budget exit leaves one idle registration and repeated start does not relaunch it', async t => {
  const w = await world(t);
  await writeFile(path.join(w.project, 'budget'), '');
  const installed = await start();
  assert.ok(w.children[0]);
  assert.equal(await exited(w.children[0]), 0);
  const idle = await status();
  assert.equal(idle.state, 'idle');
  assert.equal(idle.installed, true);
  assert.deepEqual(await start(), idle);
  assert.equal(w.boot.mock.callCount(), 1);
  assert.equal(w.resolve.mock.callCount(), 1);
  assert.equal((await stop()).state, 'absent');
  assert.deepEqual(await readdir(w.startup), []);
  assert.match(await readFile(installed.logPath, 'utf8'), /Delivered 1, stored 1/);
});

test('concurrent Windows mutations leave one shortcut and one worker', async t => {
  const w = await world(t);
  let entered = () => {};
  const validates = new Promise<void>(resolve => (entered = resolve));
  let complete = () => {};
  const release = new Promise<void>(resolve => (complete = resolve));
  t.mock.method(core.org, 'resolve', async () => {
    entered();
    await release;
    return { requested: 'dev', username, source: 'alias' };
  });
  const first = start();
  try {
    await validates;
    await assert.rejects(start(), /Another command is changing/);
    await assert.rejects(stop(), /Another command is changing/);
    assert.equal((await status()).state, 'absent');
  } finally {
    complete();
    await first;
  }
  assert.equal(w.boot.mock.callCount(), 1);
  assert.equal((await readdir(w.startup)).length, 1);
});

test('Windows rolls back failed shortcut creation and launch without leaving an installed job', async t => {
  const w = await world(t);
  const absent = await status();
  w.fault.shortcut = true;
  await assert.rejects(start(), /capture --follow/);
  assert.equal(w.boot.mock.callCount(), 0);
  assert.deepEqual(await readdir(w.startup), []);
  assert.deepEqual(await status(), absent);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);

  w.fault.shortcut = false;
  t.mock.method(serviceSystem, 'execPath', () => path.join(w.root, 'missing.exe'));
  await assert.rejects(start(), /capture --follow/);
  assert.deepEqual(await readdir(w.startup), []);
  assert.deepEqual(await status(), absent);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), [path.basename(absent.logPath)]);
});

test('Windows refuses credentialed proxies, recognizes an orphan shortcut, and stops it offline', async t => {
  const w = await world(t);
  const absent = await status();
  process.env.HTTPS_PROXY = 'https://agent:private@corp.example';
  await assert.rejects(
    start(),
    error =>
      error instanceof Error && /Cannot save HTTPS_PROXY/.test(error.message) && !error.message.includes('private')
  );
  assert.deepEqual(await readdir(w.startup), []);
  assert.equal(w.resolve.mock.callCount(), 0);
  const orphan = await writeFile(absent.startupPath, 'orphan').then(() => status());
  assert.equal(orphan.state, 'unloaded');
  assert.equal(orphan.installed, true);
  assert.deepEqual(await start(), orphan);
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.deepEqual(await stop(), absent);
});
