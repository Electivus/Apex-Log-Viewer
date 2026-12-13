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

async function readLoginArguments(file: string) {
  const link = await readFile(file);
  assert.equal(link.readUInt32LE(0), 76);
  assert.equal(link.subarray(4, 20).toString('hex'), '0114020000000000c000000000000046');
  assert.equal(link.readUInt32LE(20), 0x020002b4);
  assert.equal(link.readUInt32LE(60), 7);

  let offset = 76;
  function readString() {
    const size = 2 * link.readUInt16LE(offset);
    offset += 2;
    const value = link.toString('utf16le', offset, offset + size);
    offset += size;
    return value;
  }

  assert.equal(readString(), 'Electivus Custom Logs capture');
  assert.equal(readString(), path.dirname(process.execPath));
  const args = readString();
  assert.match(
    args,
    /^"[^"]+windowsLogWorker\.ts" "login" "[^"]+user data & João's 日本語[^"]+\.json" "[a-f0-9]{32}"$/
  );
  assert.equal(link.readUInt32LE(offset), 0x314);
  assert.equal(link.readUInt32LE(offset + 4), 0xa0000001);
  assert.equal(link.toString('utf16le', offset + 268, offset + 0x314).split('\0')[0], process.execPath);
  assert.equal(link.readUInt32LE(offset + 0x314), 0);
  return [...args.matchAll(/"([^"]*)"/g)].map(match => match[1] ?? '');
}

async function world(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'alv win '));
  const project = path.join(root, "project & O'Brien 日本語");
  const localAppData = path.join(root, "user data & João's 日本語");
  const roaming = path.join(root, "Redirected & O'Brien 日本語");
  const startup = path.join(roaming, 'Start Menu');
  const nested = path.join(project, 'src');
  await mkdir(nested, { recursive: true });
  await mkdir(startup, { recursive: true });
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
  const systemRoot = process.env.SystemRoot ?? root;
  const reg = path.join(systemRoot, 'System32', 'reg.exe');
  if (systemRoot === root) {
    await mkdir(path.dirname(reg));
    await writeFile(reg, '');
  }
  t.mock.property(process, 'env', { ...loginEnv, SystemRoot: systemRoot, APPDATA: roaming });
  t.mock.method(serviceSystem, 'platform', () => 'win32');
  t.mock.method(serviceSystem, 'cwd', () => nested);
  t.mock.method(serviceSystem, 'authHome', () => root);
  t.mock.method(serviceSystem, 'accountHome', () => root);
  t.mock.method(windowsServiceSystem, 'dataHome', () => localAppData);
  t.mock.method(windowsServiceSystem, 'workerPath', () => worker);
  const key = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
  const registry = { row: `Startup    REG_EXPAND_SZ    %AppData%${path.sep}Start Menu`, code: 0, encoding: 'utf8' };
  const boot = t.mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    if (file === reg) {
      assert.deepEqual(args, ['query', 'HKCU\\' + key, '/v', 'Startup']);
      assert.equal(options.shell, undefined);
      assert.doesNotMatch(JSON.stringify(options.env), /not-for-login-1748|--inspect|corp\.example/);
      const output = `\r\nHKEY_CURRENT_USER\\${key}\r\n    ${registry.row}\r\n\r\n`;
      return realSpawn(
        process.execPath,
        [
          '-e',
          'process.stdout.write(process.argv[1], process.argv[2]); process.exitCode = Number(process.argv[3])',
          output,
          registry.encoding,
          String(registry.code)
        ],
        options
      );
    }
    assert.ok(file === process.execPath || file === path.join(root, 'missing.exe'), `Unexpected program: ${file}`);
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
    registry,
    resolve,
    sources,
    loginEnv
  };
}

test('Windows finds redirected Startup folders without a script interpreter', async t => {
  const w = await world(t);
  assert.equal(path.dirname((await status()).startupPath), w.startup);

  const redirected = path.join(w.startup, 'Team 100%', 'Startup');
  await mkdir(redirected, { recursive: true });
  w.registry.row += path.sep + path.join('Team 100%', 'Startup');
  assert.equal(path.dirname((await status()).startupPath), redirected);

  const literal = path.join(w.root, '%APPDATA% Start Menu 日本語');
  w.registry.encoding = 'utf16le';
  await mkdir(literal);
  w.registry.row = 'Startup    REG_SZ    ' + literal;
  assert.equal(path.dirname((await status()).startupPath), literal);
});

test('Windows refuses blocked or ambiguous Startup discovery before preparing a job', async t => {
  const w = await world(t);
  w.registry.code = 1;
  for (const command of [start, status, stop]) await assert.rejects(command(), /capture --follow/);
  w.registry.code = 0;
  for (const row of [
    '',
    'Startup REG_BINARY 00',
    'Startup REG_SZ relative',
    'Startup REG_EXPAND_SZ %NOT_DEFINED%',
    'Startup REG_SZ ' + w.startup,
    'Startup REG_SZ ' + w.root + path.sep + '.',
    'Startup REG_SZ ' + path.join(w.root, 'missing'),
    'Startup REG_SZ ' + w.root + '\r\n    Startup REG_SZ ' + w.startup
  ]) {
    w.registry.row = row;
    await assert.rejects(start(), /capture --follow/);
  }
  w.registry.row = 'Startup REG_SZ ' + w.root;
  t.mock.method(windowsProcessSystem, 'shortcutExists', async () => {
    throw new Error('Access denied.');
  });
  await assert.rejects(start(), /capture --follow/);
  await assert.rejects(readdir(path.join(w.root, 'missing')), { code: 'ENOENT' });
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.deepEqual(await readdir(w.startup), []);
});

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

  const loginArgs = await readLoginArguments(result.startupPath);
  const launch = w.boot.mock.calls.find(c => c.arguments[0] === process.execPath)?.arguments[2];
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

  w.registry.code = 1;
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
  w.registry.code = 0;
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
  const [, , file, id] = await readLoginArguments(installed.startupPath);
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
  assert.equal(w.children.length, 1);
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
  assert.equal(w.children.length, 1);
  assert.equal((await readdir(w.startup)).length, 1);
});

test('Windows rolls back failed shortcut creation and launch without leaving an installed job', async t => {
  const w = await world(t);
  const absent = await status();
  for (const [node, entry] of [
    [path.join(w.root, '%TEMP%', 'node.exe'), worker],
    [path.join(w.root, 'a'.repeat(260), 'node.exe'), worker],
    [process.execPath, path.join(w.root, '%TEMP%', 'worker.js')],
    [process.execPath, 'a'.repeat(32_767)]
  ] as const) {
    t.mock.method(serviceSystem, 'execPath', () => node, { times: 1 });
    t.mock.method(windowsServiceSystem, 'workerPath', () => entry, { times: 1 });
    await assert.rejects(start(), /capture --follow/);
    assert.deepEqual(await readdir(w.startup), []);
    assert.deepEqual(await status(), absent);
    assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
  }

  assert.equal(w.children.length, 0);
  t.mock.method(serviceSystem, 'execPath', () => path.join(w.root, 'missing.exe'));
  await assert.rejects(start(), /capture --follow/);
  assert.deepEqual(await readdir(w.startup), []);
  assert.deepEqual(await status(), absent);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), [path.basename(absent.logPath)]);
});

test('Windows removes its job if the Startup destination becomes unavailable during installation', async t => {
  const w = await world(t);
  const absent = await status();
  t.mock.method(core.customLog, 'sources', async () => {
    await mkdir(absent.startupPath);
    return { sources: [ready], issues: [] };
  });
  await assert.rejects(start(), /capture --follow/);
  assert.equal(w.children.length, 0);
  assert.deepEqual(await readdir(absent.startupPath), []);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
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
