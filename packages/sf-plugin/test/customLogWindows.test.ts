import assert from 'node:assert/strict';
import childProcess, { type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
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
import { askWorker, bind, endpoint, runWindowsWorker } from '../src/windowsLogProcess.ts';
import { windowsServiceSystem } from '../src/windowsLogService.ts';
import { windowsProcessSystem } from '../src/windowsLogSystem.ts';
import { checkRunPolicy, deleteValue, readValue, windowsRegistrySystem, writeString } from '../src/windowsRegistry.ts';
import { withStreams } from './support/streams.ts';
import {
  binary,
  dword,
  expandable,
  MemoryRegistry,
  policyKey,
  runKey,
  shellFolders,
  text
} from './support/windowsRegistry.ts';
import { legacyShortcut, waitForFile, withWorkerPreload } from './support/windowsWorker.ts';

const config = await Config.load({ root: fileURLToPath(new URL('..', import.meta.url)) });
const source = 'app & "events"';
const username = 'pinned@example.invalid';
const argv = ['-o', 'dev', '--source', source, '--json'];
const realSpawn = windowsProcessSystem.spawn;
const node = path.join(path.parse(process.execPath).root, 'Program Files', 'Node & João 日本語', 'node.exe');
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

async function legacy(startup: string, withJob = true) {
  const info = await status();
  const file = info.logPath.replace(/\.log$/, '.json');
  const id = randomBytes(16).toString('hex');
  const startupPath = path.join(startup, 'Electivus Custom Logs - ' + info.label.slice(-32) + '.lnk');
  const job = {
    id,
    projectRoot: info.projectRoot,
    username,
    source,
    startupPath,
    authHome: path.dirname(file),
    network: {}
  };
  await mkdir(path.dirname(file), { recursive: true });
  if (withJob) await writeFile(file, JSON.stringify(job));
  await writeFile(startupPath, legacyShortcut(file, id));
  return { file, startupPath, id };
}

const hostedWindows = {
  skip: process.platform !== 'win32' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted'
};

test(
  'Hosted Windows runner reads the real Run key and login policy without registering a service',
  hostedWindows,
  async t => {
    const project = await mkdtemp(path.join(tmpdir(), 'alv-status-'));
    t.after(() => rm(project, { recursive: true, force: true }));
    await writeFile(path.join(project, 'sfdx-project.json'), '{"packageDirectories":[]}');
    t.mock.method(serviceSystem, 'cwd', () => project);
    const absent = await status();
    assert.equal(absent.state, 'absent');
    assert.equal(absent.startupPath, 'HKCU\\' + runKey + '\\' + absent.label);
    checkRunPolicy();
  }
);

test('Hosted Windows runner writes, reads and deletes values in its own registry key', hostedWindows, t => {
  const native: typeof import('native-reg') = createRequire(import.meta.url)('native-reg');
  const key = 'Software\\Electivus-test-' + randomBytes(16).toString('hex');
  t.after(() => native.deleteTree(native.HKCU, key));
  const name = 'capture é 日本語';
  const command = '"C:\\Usuários\\João 日本語 😀\\node.exe" "worker.js" login %TEMP%';

  assert.equal(readValue(key, name), undefined);
  deleteValue(key, name);
  writeString(key, name, command);
  assert.deepEqual(readValue(key, name), { type: 'REG_SZ', data: command });
  writeString(key, 'other', 'unrelated');

  const handle = native.openKey(native.HKCU, key, native.Access.SET_VALUE);
  assert.ok(handle);
  try {
    native.setValueEXPAND_SZ(handle, 'folder', '%APPDATA%\\João');
    native.setValueDWORD(handle, 'flag', 1);
    native.setValueMULTI_SZ(handle, 'list', ['a', 'b']);
  } finally {
    native.closeKey(handle);
  }
  assert.deepEqual(readValue(key, 'folder'), { type: 'REG_EXPAND_SZ', data: '%APPDATA%\\João' });
  assert.deepEqual(readValue(key, 'flag'), { type: 'REG_DWORD', data: 1 });
  assert.deepEqual(readValue(key, 'list'), { type: 'other' });

  deleteValue(key, name);
  assert.equal(readValue(key, name), undefined);
  assert.deepEqual(readValue(key, 'other'), { type: 'REG_SZ', data: 'unrelated' });
});

async function world(t: TestContext) {
  t.diagnostic('Windows registry and Salesforce responses are simulated.');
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
  const foreign: string[] = [];
  const registry = new MemoryRegistry();
  const savedEnv = process.env;
  t.after(async () => {
    await writeFile(path.join(project, 'release-worker'), '');
    // A failed test can leave a service that stop refuses to touch. Waiting for its worker would hang the suite.
    await stop().catch(() => children.forEach(child => child.kill()));
    process.env = savedEnv;
    await Promise.all(children.map(exited));
    await rm(root, { force: true, recursive: true, maxRetries: 5 });
    process.exitCode = undefined;
    t.mock.restoreAll();
    syncBuiltinESMExports();
    assert.deepEqual(foreign, [], 'The service started a program other than Node.');
    assert.equal(registry.openHandles.size, 0, 'The service left a registry key open.');
  });

  const loginEnv = { TMPDIR: tmpdir(), SystemRoot: process.env.SystemRoot, LOCALAPPDATA: localAppData };
  process.env = { ...loginEnv, APPDATA: roaming };
  t.mock.method(serviceSystem, 'platform', () => 'win32');
  t.mock.method(serviceSystem, 'execPath', () => node);
  t.mock.method(serviceSystem, 'cwd', () => nested);
  t.mock.method(serviceSystem, 'authHome', () => root);
  t.mock.method(serviceSystem, 'accountHome', () => root);
  t.mock.method(windowsServiceSystem, 'dataHome', () => localAppData);
  t.mock.method(windowsServiceSystem, 'workerPath', () => worker);
  registry.keys.set(shellFolders, new Map([['Startup', expandable(`%AppData%${path.sep}Start Menu`)]]));
  registry.keys.set(policyKey, new Map());
  registry.keys.set(runKey, new Map());
  // Worker processes read the same values from this file.
  const save = () => writeFileSync(path.join(root, 'registry'), registry.toString());
  t.mock.method(windowsRegistrySystem, 'load', () => registry.native(save));

  let throughSystem = false;
  const boot = t.mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    if (file !== node && file !== path.join(path.parse(node).root, 'missing.exe')) {
      foreign.push(file);
      throw new Error('Unexpected program: ' + file);
    }
    throughSystem = true;
    try {
      const child = realSpawn(file === node ? process.execPath : file, withWorkerPreload(args), options);
      if (file === node) children.push(child);
      return child;
    } finally {
      throughSystem = false;
    }
  });
  // Catch a program that the service starts without windowsProcessSystem.
  for (const name of ['spawn', 'exec', 'execFile', 'spawnSync', 'execSync', 'execFileSync'] as const) {
    const original = childProcess[name];
    t.mock.method(childProcess, name, (file: string, ...rest: unknown[]) => {
      if (throughSystem || file === process.execPath) return Reflect.apply(original, childProcess, [file, ...rest]);
      foreign.push(file);
      throw new Error('Unexpected program: ' + file);
    });
  }
  syncBuiltinESMExports();
  const resolve = t.mock.method(core.org, 'resolve', async () => ({ requested: 'dev', username, source: 'alias' }));
  const sources = t.mock.method(core.customLog, 'sources', async () => ({ sources: [ready], issues: [] }));
  const folders = registry.keys.get(shellFolders) ?? assert.fail();
  const policies = registry.keys.get(policyKey) ?? assert.fail();
  return {
    root,
    nested,
    project: await realpath(project),
    startup,
    boot,
    children,
    registry,
    folders,
    policies,
    resolve,
    sources,
    loginEnv
  };
}

test('Windows finds redirected Startup folders without a script interpreter', async t => {
  const w = await world(t);
  const original = await legacy(w.startup, false);
  assert.equal((await status()).startupPath, original.startupPath);
  await stop();

  const redirected = path.join(w.startup, 'Team 100%', 'Startup');
  await mkdir(redirected, { recursive: true });
  w.folders.set('Startup', expandable(path.join('%AppData%', 'Start Menu', 'Team 100%', 'Startup')));
  await legacy(redirected, false);
  assert.equal(path.dirname((await status()).startupPath), redirected);
  await stop();

  const literal = path.join(w.root, '%APPDATA% Start Menu 日本語');
  await mkdir(literal);
  w.folders.set('Startup', text(literal));
  await legacy(literal, false);
  assert.equal(path.dirname((await status()).startupPath), literal);
});

for (const unavailable of ['lookup denied', 'missing directory', 'shortcut access denied']) {
  test('Windows can use Run without legacy Startup: ' + unavailable, async t => {
    const w = await world(t);
    if (unavailable === 'lookup denied') w.registry.denied.add(`read ${shellFolders}`);
    if (unavailable === 'missing directory') await rm(w.startup, { recursive: true });
    if (unavailable === 'shortcut access denied') {
      t.mock.method(windowsProcessSystem, 'shortcutExists', async () => {
        throw Object.assign(new Error('Access denied.'), { code: 'EACCES' });
      });
    }
    const absent = await status();
    assert.equal(absent.state, 'absent');
    assert.deepEqual(await stop(), absent);
    const running = await start();
    assert.equal(running.state, 'running');
    assert.equal(w.registry.run.size, 1);
    assert.deepEqual(await start(), running);
    assert.deepEqual(await status(), running);
    assert.equal(w.children.length, 1);
    await writeFile(path.join(w.project, 'release-worker'), '');
    assert.deepEqual(await stop(), absent);
    assert.deepEqual(await stop(), absent);
    assert.equal(w.registry.run.size, 0);
    if (unavailable === 'missing directory') await assert.rejects(readdir(w.startup), { code: 'ENOENT' });
  });
}

test('Windows does not trust ambiguous Startup paths when looking for orphans', async t => {
  const w = await world(t);
  const unresolved = path.join(w.startup, '%NOT_DEFINED%');
  await mkdir(unresolved);
  const { startupPath } = await legacy(unresolved, false);
  for (const folder of [
    undefined,
    binary(),
    dword(1),
    text(''),
    text('relative'),
    expandable(path.join('%AppData%', 'Start Menu', '%NOT_DEFINED%')),
    text(w.startup),
    text(w.root + path.sep + '.'),
    text(w.root + '\r\n' + w.startup)
  ]) {
    if (folder) w.folders.set('Startup', folder);
    else w.folders.delete('Startup');
    assert.equal((await status()).state, 'absent');
  }
  await readFile(startupPath);
});

test('Windows stop reads legacy shortcut arguments at an odd byte offset', async t => {
  const w = await world(t);
  const { file, id, startupPath } = await legacy(w.startup);
  await writeFile(startupPath, legacyShortcut(file, id, 'odd'));
  assert.equal((await stop()).state, 'absent');
  await assert.rejects(readFile(startupPath), { code: 'ENOENT' });
});

test('Windows stop refuses a description-only match or a truncated Shell Link', async t => {
  const w = await world(t);
  const { file, id, startupPath } = await legacy(w.startup);
  const valid = await readFile(startupPath);
  const odd = legacyShortcut(file, id, 'odd');
  const noArguments = Buffer.from(valid);
  noArguments.writeUInt32LE(valid.readUInt32LE(20) & ~0x20, 20);
  for (const invalid of [
    legacyShortcut(file, id, 'description'),
    noArguments,
    valid.subarray(0, 75),
    odd.subarray(0, 83),
    odd.subarray(0, -6),
    valid.subarray(0, -1)
  ]) {
    await writeFile(startupPath, invalid);
    await assert.rejects(stop(), /does not belong/);
    assert.deepEqual(await readFile(startupPath), invalid);
    assert.equal((await status()).state, 'idle');
  }
});

test('Windows cannot claim a known shortcut was removed if access is denied or it was replaced', async t => {
  const w = await world(t);
  const { file, startupPath, id } = await legacy(w.startup);
  const saved = await readFile(file);
  const denied = t.mock.method(windowsProcessSystem, 'shortcutExists', async () => {
    throw Object.assign(new Error('Access denied.'), { code: 'EACCES' });
  });
  for (const command of [start, status, stop]) await assert.rejects(command(), /Cannot access.+Startup/);
  denied.mock.restore();
  const alternateCase = file.replace('user data', 'USER DATA');
  const other = existsSync(alternateCase) ? path.join(w.root, path.basename(file)) : alternateCase;
  await mkdir(path.dirname(other), { recursive: true });
  await writeFile(other, saved, { flag: 'wx' });
  for (const [target, token] of [
    [file, randomBytes(16).toString('hex')],
    [other, id]
  ] as const) {
    const foreign = legacyShortcut(target, token);
    await writeFile(startupPath, foreign);
    await assert.rejects(stop(), /does not belong/);
    assert.deepEqual(await readFile(startupPath), foreign);
  }
  await writeFile(startupPath, 'another app');
  await assert.rejects(stop(), /does not belong/);
  assert.equal(await readFile(startupPath, 'utf8'), 'another app');
  await rm(startupPath);
  await mkdir(startupPath);
  await assert.rejects(stop(), /Cannot access.+Startup/);
  assert.deepEqual(await readdir(startupPath), []);
  assert.deepEqual(await readFile(file), saved);
  assert.equal(w.registry.run.size, 0);
  assert.equal(w.resolve.mock.callCount(), 0);
});

test('an unreadable service definition is not treated as a missing legacy shortcut', async t => {
  const w = await world(t);
  const { file } = await legacy(w.startup);
  await rm(file);
  await mkdir(file);
  w.registry.denied.add(`read ${shellFolders}`);
  for (const command of [start, status, stop]) await assert.rejects(command(), { code: 'EISDIR' });
  assert.equal(w.registry.run.size, 0);
  assert.equal(w.resolve.mock.callCount(), 0);
});

test('an orphan invisible during installation cannot start another capture or be removed by a Run stop', async t => {
  const w = await world(t);
  const { file, id, startupPath } = await legacy(w.startup, false);
  w.registry.denied.add(`read ${shellFolders}`);
  const running = await start();
  await waitForFile(path.join(w.project, 'worker-started'));
  const login = realSpawn(process.execPath, withWorkerPreload([worker, 'login', file, id]), {
    stdio: 'ignore',
    env: w.loginEnv
  });
  assert.equal(await exited(login), 0);
  w.registry.denied.clear();
  assert.deepEqual(await status(), running);
  assert.deepEqual(await start(), running);
  assert.equal((await readFile(path.join(w.project, 'worker-calls'), 'utf8')).trim().split('\n').length, 1);
  await writeFile(path.join(w.project, 'release-worker'), '');
  await stop();
  assert.equal(w.registry.run.size, 0);
  assert.equal((await status()).state, 'unloaded');
  assert.equal((await status()).startupPath, startupPath);
  await stop();
  assert.equal((await status()).state, 'absent');
});

test('Windows installs without write access to Startup', async t => {
  const w = await world(t);
  await chmod(w.startup, 0o555);
  try {
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      await assert.rejects(mkdtemp(path.join(w.startup, '.electivus-')), { code: 'EACCES' });
    }
    const installed = await start();
    assert.equal(installed.state, 'running');
    assert.deepEqual(await readdir(w.startup), []);
    await writeFile(path.join(w.project, 'release-worker'), '');
    assert.equal((await stop()).state, 'absent');
  } finally {
    await chmod(w.startup, 0o755);
  }
});

test('Windows registers login in HKCU, scopes the worker environment, and waits for offline cleanup', async t => {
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
  assert.equal(result.startupPath, 'HKCU\\' + runKey + '\\' + result.label);
  assert.ok(!('plistPath' in result));
  assert.deepEqual(w.resolve.mock.calls[0]?.arguments, [{ targetOrg: 'dev' }]);
  assert.deepEqual(w.sources.mock.calls[0]?.arguments, [{ targetOrg: username, projectDir: w.project }]);

  const command = w.registry.command(result.label);
  const id = command?.split(' ').at(-1);
  assert.ok(id && /^[a-f0-9]{32}$/.test(id));
  assert.equal(command, `"${node}" "${worker}" login ${result.label.slice(-32)} ${id}`);
  assert.ok(command.length <= 260);
  const loginArgs = [worker, 'login', result.label.slice(-32), id];
  const launch = w.boot.mock.calls.find(c => c.arguments[0] === node)?.arguments[2];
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
  const file = result.logPath.replace(/\.log$/, '.json');
  const definition = await readFile(file, 'utf8');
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

  w.registry.denied.add(`read ${shellFolders}`);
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
  assert.equal(w.registry.run.size, 0);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.equal(await readFile(savedEvent, 'utf8'), 'stored event');
  assert.doesNotMatch(await readFile(result.logPath, 'utf8'), /do not repeat this row/);
  assert.equal(w.resolve.mock.callCount(), 1);
  w.registry.denied.clear();
  assert.equal((await stop()).state, 'absent');

  const stale = realSpawn(process.execPath, withWorkerPreload(loginArgs), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(stale), 0);
  assert.equal((await readFile(trace, 'utf8')).trim().split('\n').length, 1);
});

test('Windows stops a legacy login worker when only the case of LOCALAPPDATA changed', async t => {
  const w = await world(t);
  const { startupPath, file, id } = await legacy(w.startup);
  w.registry.denied.add(`read ${shellFolders}`).add(`read ${runKey}`);
  const idle = await status();
  assert.equal(idle.state, 'idle');
  assert.equal(idle.startupPath, startupPath);
  assert.deepEqual(await start(), idle);
  assert.equal(w.resolve.mock.callCount(), 0);
  const loginArgs = [worker, 'login', file, id];
  const login = realSpawn(process.execPath, withWorkerPreload(loginArgs), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(login), 0);
  await waitForFile(path.join(w.project, 'worker-started'));
  const running = await status();
  assert.equal(running.state, 'running');
  assert.deepEqual(await start(), running);
  assert.equal(w.registry.run.size, 0);
  const home = w.loginEnv.LOCALAPPDATA;
  const alias = home.replace('user data', 'USER DATA');
  if (!existsSync(alias)) await symlink(home, alias, 'junction');
  const changedHome = t.mock.method(windowsServiceSystem, 'dataHome', () => alias);
  try {
    const sameJob = await status();
    assert.equal(sameJob.state, 'running');
    assert.equal(sameJob.pid, running.pid);
    await writeFile(path.join(w.project, 'release-worker'), '');
    assert.equal((await stop()).state, 'absent');
  } finally {
    changedHome.mock.restore();
  }
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  await assert.rejects(readFile(startupPath), { code: 'ENOENT' });
  w.registry.denied.clear();
  const installed = await start();
  assert.equal(w.registry.run.size, 1);
  assert.equal(installed.state, 'running');
  assert.deepEqual(await readdir(w.startup), []);
});

test('Windows isolates two services and leaves unrelated and replaced Run entries intact', async t => {
  const w = await world(t);
  const other = ['-o', 'dev-2', '--source', source, '--json'];
  w.registry.run.set('OtherApp', text('"Other App" --unrelated'));
  const one = await start();
  const two = await start(other);
  assert.notEqual(one.label, two.label);
  assert.equal(w.registry.run.size, 3);
  await writeFile(path.join(w.project, 'release-worker'), '');
  await stop(other);
  assert.equal(w.registry.run.has(two.label), false);
  assert.deepEqual(await status(), one);
  assert.deepEqual(await start(), one);
  const original = w.registry.command(one.label);
  assert.ok(original);
  w.registry.run.set(one.label, text('another program'));
  for (const command of [start, status, stop]) await assert.rejects(command(), /another installation/);
  assert.equal(w.registry.command(one.label), 'another program');
  w.registry.run.set(one.label, text(original));
  assert.equal((await stop()).state, 'absent');
  assert.deepEqual([...w.registry.run], [['OtherApp', text('"Other App" --unrelated')]]);
});

test('Windows never replaces a Run value created during preparation', async t => {
  const w = await world(t);
  const absent = await status();
  t.mock.method(core.customLog, 'sources', async () => {
    w.registry.run.set(absent.label, text('do not overwrite'));
    return { sources: [ready], issues: [] };
  });
  await assert.rejects(start(), /already exists/);
  await assert.rejects(stop(), /another installation/);
  assert.equal(w.registry.command(absent.label), 'do not overwrite');
  assert.equal(w.children.length, 0);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
});

test('a Windows login starts a new worker only while the original Run registration exists', async t => {
  const w = await world(t);
  await writeFile(path.join(w.project, 'budget'), '');
  const installed = await start();
  assert.ok(w.children[0]);
  await exited(w.children[0]);
  const command = w.registry.command(installed.label);
  const id = command?.split(' ').at(-1);
  assert.ok(command && id);
  const file = installed.logPath.replace(/\.log$/, '.json');
  w.registry.run.delete(installed.label);
  const outcomes: string[] = [];
  await runWindowsWorker(
    file,
    id,
    async () => assert.fail('captured without registration'),
    value => outcomes.push(value)
  );
  assert.deepEqual(outcomes, ['unregistered']);
  assert.equal((await status()).installed, false);
  w.registry.run.set(installed.label, text(command));
  assert.equal((await status()).state, 'idle');
  await rm(path.join(w.project, 'budget'));
  await rm(path.join(w.project, 'worker-started'));
  const args = [worker, 'login', installed.label.slice(-32), id];
  const login = realSpawn(process.execPath, withWorkerPreload(args), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(login), 0);
  await waitForFile(path.join(w.project, 'worker-started'));
  const running = await status();
  assert.equal(running.state, 'running');
  assert.notEqual(running.pid, w.children[0].pid);
  assert.equal((await readFile(path.join(w.project, 'worker-calls'), 'utf8')).trim().split('\n').length, 2);
});

test('a delayed Windows worker cannot capture through a replacement shortcut', async t => {
  const w = await world(t);
  const { file, id, startupPath } = await legacy(w.startup);
  t.mock.method(
    windowsProcessSystem,
    'shortcutExists',
    async () => {
      const next = { ...JSON.parse(await readFile(file, 'utf8')), id: 'a'.repeat(32) };
      await writeFile(file, JSON.stringify(next));
      await writeFile(startupPath, 'another installation');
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

test('only status can recheck the endpoint when the worker exits without a reply', async () => {
  const id = randomBytes(16).toString('hex');
  const worker = createServer(socket =>
    socket.once('data', () => {
      worker.close();
      socket.destroy();
    })
  );
  await bind(worker, endpoint(id));
  assert.equal(await askWorker(id, 'status'), undefined);

  await bind(worker, endpoint(id));
  assert.equal(await askWorker(id, 'stop'), '', 'an empty reply does not confirm a stop');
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

test('concurrent Windows mutations leave one Run value and one worker', async t => {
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
  assert.equal(w.registry.run.size, 1);
});

test('Windows rejects unsafe or long commands and rolls back a failed launch', async t => {
  const w = await world(t);
  const absent = await status();
  for (const [node, entry] of [
    [path.join(w.root, '%TEMP%', 'node.exe'), worker],
    [path.join(w.root, 'a'.repeat(260), 'node.exe'), worker],
    [process.execPath, path.join(w.root, '%TEMP%', 'worker.js')],
    [process.execPath, 'a'.repeat(32_767)],
    [process.execPath, path.join(w.root, 'invalid"path')]
  ] as const) {
    t.mock.method(serviceSystem, 'execPath', () => node, { times: 1 });
    t.mock.method(windowsServiceSystem, 'workerPath', () => entry, { times: 1 });
    await assert.rejects(start(), /capture --follow/);
    assert.deepEqual(await readdir(w.startup), []);
    assert.deepEqual(await status(), absent);
    assert.equal(w.registry.run.size, 0);
  }

  assert.equal(w.children.length, 0);
  t.mock.method(serviceSystem, 'execPath', () => path.join(path.parse(node).root, 'missing.exe'));
  await assert.rejects(start(), /capture --follow/);
  assert.deepEqual(await readdir(w.startup), []);
  assert.deepEqual(await status(), absent);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), [path.basename(absent.logPath)]);
});

test('Windows distinguishes a missing Run key from a denied read and checks the value type', async t => {
  const w = await world(t);
  w.registry.keys.delete(runKey);
  w.registry.keys.delete(policyKey);
  const absent = await status();
  assert.equal(absent.state, 'absent');
  const current = await start();
  const command = w.registry.command(current.label);
  assert.ok(command);
  for (const wrongType of [expandable(command), binary(), dword(1)]) {
    w.registry.run.set(current.label, wrongType);
    for (const action of [start, status, stop]) {
      await assert.rejects(action(), /Cannot verify.+REG_SZ.+capture --follow/);
    }
    assert.deepEqual(w.registry.run.get(current.label), wrongType);
  }
  w.registry.run.set(current.label, text(command));
  assert.deepEqual(await status(), current);
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.deepEqual(await stop(), absent);
});

test('Windows accepts a 260-character command but rejects 261 before registration', async t => {
  const w = await world(t);
  const prefix = path.parse(node).root;
  const command = `"${prefix}node.exe" "${worker}" login ${'0'.repeat(32)} ${'0'.repeat(32)}`;
  const exact = prefix + 'x'.repeat(260 - command.length) + 'node.exe';
  t.mock.method(serviceSystem, 'execPath', () => exact + 'x', { times: 1 });
  await assert.rejects(start(), /260 characters/);
  assert.equal(w.resolve.mock.callCount(), 0);
  w.registry.denied.add(`write ${runKey}`);
  t.mock.method(serviceSystem, 'execPath', () => exact, { times: 1 });
  await assert.rejects(start(), /Cannot write/);
  assert.equal(w.registry.run.size, 0);
});

test('Windows respects explicit user Run policy despite an accessible Run key', async t => {
  const w = await world(t);
  w.registry.denied.add(`read ${policyKey}`);
  await assert.rejects(start(), /Cannot read.+Policies.+Access was denied.+capture --follow/);
  w.registry.denied.clear();
  w.policies.set('DisableCurrentUserRun', text('0'));
  await assert.rejects(start(), /Cannot verify.+DisableCurrentUserRun.+capture --follow/);
  w.policies.set('DisableCurrentUserRun', dword(1));
  await assert.rejects(start(), /policy.+DisableCurrentUserRun.+capture --follow/);
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.equal(w.registry.run.size, 0);
  w.policies.set('DisableCurrentUserRun', dword(0));
  w.registry.denied.add(`read ${shellFolders}`);
  assert.equal((await start()).state, 'running');
  w.policies.set('DisableCurrentUserRun', dword(1));
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.equal((await stop()).state, 'absent');
  assert.equal(w.registry.run.size, 0);
});

test('Windows reports registry access failures and keeps a failed stop retryable', async t => {
  const w = await world(t);
  const absent = await status();
  w.registry.denied.add(`read ${shellFolders}`).add(`read ${runKey}`);
  for (const command of [start, status, stop]) {
    await assert.rejects(command(), /Cannot read.+Run\. Access was denied.+permissions.+capture --follow/);
  }
  assert.equal(w.resolve.mock.callCount(), 0);
  w.registry.denied.delete(`read ${runKey}`);
  w.registry.denied.add(`write ${runKey}`);
  await assert.rejects(start(), /Cannot write.+Run\. Access was denied.+permissions.+capture --follow/);
  assert.equal(w.children.length, 0);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
  assert.deepEqual(await status(), absent);
  w.registry.denied.delete(`write ${runKey}`);
  const current = await start();
  w.registry.denied.add(`write ${runKey}`);
  await assert.rejects(stop(), /Cannot delete.+Run\. Access was denied.+permissions.+capture --follow/);
  assert.deepEqual(await status(), current);
  w.registry.denied.clear();
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.deepEqual(await stop(), absent);
  assert.deepEqual(await stop(), absent);
});

test('Windows names a native registry module that cannot load and keeps an existing service', async t => {
  const w = await world(t);
  const current = await start();
  const command = w.registry.command(current.label);
  const load = t.mock.method(windowsRegistrySystem, 'load', () => {
    throw Object.assign(new Error('An Application Control policy has blocked this file.\r\nC:\\node.napi.node'), {
      code: 'ERR_DLOPEN_FAILED'
    });
  });
  for (const action of [start, status, stop]) {
    await assert.rejects(
      action(),
      /Cannot load the native-reg module.+Application Control policy has blocked this file\. C:\\node\.napi\.node.+capture --follow/
    );
  }
  load.mock.restore();
  assert.equal(w.registry.command(current.label), command);
  assert.deepEqual(await status(), current);
});

test('Windows compares a command with non-ASCII paths exactly', async t => {
  const w = await world(t);
  const current = await start();
  const command = w.registry.command(current.label);
  assert.ok(command);
  assert.match(command, /João 日本語/);
  for (const other of [
    command.replace('João', 'Joao'),
    command.replace('João', 'Joa\u0303o'),
    command.replace('日本語', '???'),
    command.replace('João', 'JOÃO')
  ]) {
    w.registry.run.set(current.label, text(other));
    for (const action of [start, status, stop]) await assert.rejects(action(), /another installation/);
    assert.equal(w.registry.command(current.label), other);
  }
  w.registry.run.set(current.label, text(command));
  assert.deepEqual(await status(), current);
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.equal((await stop()).state, 'absent');
  assert.equal(w.registry.run.size, 0);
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
  await legacy(w.startup, false);
  const orphan = await status();
  assert.equal(orphan.state, 'unloaded');
  assert.equal(orphan.installed, true);
  assert.deepEqual(await start(), orphan);
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.deepEqual(await stop(), absent);
});
