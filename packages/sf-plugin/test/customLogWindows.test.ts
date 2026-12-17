import assert from 'node:assert/strict';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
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
import { checkRunPolicy, windowsProcessSystem } from '../src/windowsLogSystem.ts';
import { windowsServiceSystem } from '../src/windowsLogService.ts';
import { withStreams } from './support/streams.ts';
import { legacyShortcut, waitForFile, withWorkerPreload } from './support/windowsWorker.ts';

const config = await Config.load({ root: fileURLToPath(new URL('..', import.meta.url)) });
const source = 'app & "events"';
const username = 'pinned@example.invalid';
const argv = ['-o', 'dev', '--source', source, '--json'];
const realSpawn = windowsProcessSystem.spawn;
const node = path.join(path.parse(process.execPath).root, 'Program Files', 'Node & João 日本語', 'node.exe');
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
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

test(
  'Hosted Windows runner reads the real Run key and login policy without registering a service',
  { skip: process.platform !== 'win32' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' },
  async t => {
    const project = await mkdtemp(path.join(tmpdir(), 'alv-status-'));
    t.after(() => rm(project, { recursive: true, force: true }));
    await writeFile(path.join(project, 'sfdx-project.json'), '{"packageDirectories":[]}');
    t.mock.method(serviceSystem, 'cwd', () => project);
    const absent = await status();
    assert.equal(absent.state, 'absent');
    assert.equal(absent.startupPath, runKey + '\\' + absent.label);
    await checkRunPolicy();
  }
);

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
  t.after(async () => {
    await writeFile(path.join(project, 'release-worker'), '');
    await stop().catch(() => {});
    await Promise.all(children.map(exited));
    await rm(root, { force: true, recursive: true, maxRetries: 5 });
    process.exitCode = undefined;
  });

  const systemRoot = process.env.SystemRoot ?? root;
  const loginEnv = { TMPDIR: tmpdir(), SystemRoot: systemRoot, LOCALAPPDATA: localAppData };
  const reg = path.join(systemRoot, 'System32', 'reg.exe');
  if (systemRoot === root) {
    await mkdir(path.dirname(reg));
    await writeFile(reg, '');
  }
  t.mock.property(process, 'env', { ...loginEnv, SystemRoot: systemRoot, APPDATA: roaming });
  t.mock.method(serviceSystem, 'platform', () => 'win32');
  t.mock.method(serviceSystem, 'execPath', () => node);
  t.mock.method(serviceSystem, 'cwd', () => nested);
  t.mock.method(serviceSystem, 'authHome', () => root);
  t.mock.method(serviceSystem, 'accountHome', () => root);
  t.mock.method(windowsServiceSystem, 'dataHome', () => localAppData);
  t.mock.method(windowsServiceSystem, 'workerPath', () => worker);
  const key = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
  const policyKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer';
  const registry = {
    row: `Startup    REG_EXPAND_SZ    %AppData%${path.sep}Start Menu`,
    code: 0,
    encoding: 'utf8',
    denied: '',
    missingKey: false,
    policy: '',
    type: 'REG_SZ',
    values: new Map<string, string>()
  };
  const boot = t.mock.method(windowsProcessSystem, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    if (file === reg) {
      assert.equal(options.shell, undefined);
      assert.doesNotMatch(JSON.stringify(options.env), /not-for-login-1748|--inspect|corp\.example/);
      let output: string;
      let code: number;
      if (args[1] === runKey) {
        const [action, , , name, , , , command] = args;
        code = registry.denied === action ? 1 : 0;
        if (action === 'add') {
          assert.ok(name && command);
          assert.deepEqual(args, ['add', runKey, '/v', name, '/t', 'REG_SZ', '/d', command]);
          if (!code) {
            assert.ok(!registry.values.has(name));
            registry.missingKey = false;
            registry.values.set(name, command);
          }
        } else if (action === 'delete') {
          assert.ok(name);
          assert.deepEqual(args, ['delete', runKey, '/v', name, '/f']);
          if (!code) assert.ok(registry.values.delete(name));
        } else if (args[2] === '/v') {
          assert.ok(name);
          assert.deepEqual(args, ['query', runKey, '/v', name]);
          if (!registry.values.has(name)) code = 1;
        } else if (args[2] === '/f') {
          assert.deepEqual(args, ['query', runKey, '/f', name, '/d', '/e', '/c', '/t', 'REG_SZ']);
        } else {
          assert.deepEqual(args, ['query', runKey]);
          if (registry.missingKey) code = 1;
        }
        const rows = [...registry.values]
          .filter(([label, value]) => !name || (args[2] === '/v' ? label === name : value === name))
          .map(([label, value]) => `    ${label}    ${registry.type}    ${value}`);
        output = rows.length
          ? '\r\n' + runKey.replace('HKCU', 'HKEY_CURRENT_USER') + '\r\n' + rows.join('\r\n') + '\r\n'
          : '\r\n';
        writeFileSync(path.join(root, 'run-values'), output, 'utf16le');
      } else if (args[1] === policyKey) {
        assert.equal(args[0], 'query');
        if (args.length > 2) assert.deepEqual(args.slice(2), ['/v', 'DisableCurrentUserRun']);
        output = policyKey.replace('HKCU', 'HKEY_CURRENT_USER') + '\r\n';
        if (registry.policy) output += '    DisableCurrentUserRun    REG_DWORD    ' + registry.policy + '\r\n';
        code =
          registry.policy === 'missing' || registry.policy === 'denied' || (!registry.policy && args.length > 2)
            ? 1
            : 0;
      } else if (args[1] === policyKey.slice(0, -9)) {
        assert.deepEqual(args, ['query', policyKey.slice(0, -9)]);
        const header = policyKey.replace('HKCU', 'HKEY_CURRENT_USER');
        output = header.slice(0, -9) + '\r\n    ' + header + '\r\n';
        code = registry.policy === 'missing' ? 1 : 0;
      } else if (args[1] === runKey.slice(0, -4)) {
        assert.deepEqual(args, ['query', runKey.slice(0, -4)]);
        const header = runKey.replace('HKCU', 'HKEY_CURRENT_USER');
        output = header.slice(0, -4) + '\\Explorer\r\n' + (registry.missingKey ? '' : header) + '\r\n';
        code = 0;
      } else {
        assert.deepEqual(args, ['query', 'HKCU\\' + key, '/v', 'Startup']);
        output = `\r\nHKEY_CURRENT_USER\\${key}\r\n    ${registry.row}\r\n\r\n`;
        code = registry.code;
      }
      return realSpawn(
        process.execPath,
        [
          '-e',
          'process.stdout.write(process.argv[1], process.argv[2]); process.exitCode = Number(process.argv[3])',
          output,
          registry.encoding,
          String(code)
        ],
        options
      );
    }
    assert.ok(file === node || file === path.join(path.parse(node).root, 'missing.exe'), `Unexpected program: ${file}`);
    const child = realSpawn(file === node ? process.execPath : file, withWorkerPreload(args), options);
    if (file === node) children.push(child);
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
  const original = await legacy(w.startup, false);
  assert.equal((await status()).startupPath, original.startupPath);
  await stop();

  const redirected = path.join(w.startup, 'Team 100%', 'Startup');
  await mkdir(redirected, { recursive: true });
  w.registry.row += path.sep + path.join('Team 100%', 'Startup');
  await legacy(redirected, false);
  assert.equal(path.dirname((await status()).startupPath), redirected);
  await stop();

  const literal = path.join(w.root, '%APPDATA% Start Menu 日本語');
  w.registry.encoding = 'utf16le';
  await mkdir(literal);
  w.registry.row = 'Startup    REG_SZ    ' + literal;
  await legacy(literal, false);
  assert.equal(path.dirname((await status()).startupPath), literal);
});

for (const unavailable of ['lookup denied', 'missing directory', 'shortcut access denied']) {
  test('Windows can use Run without legacy Startup: ' + unavailable, async t => {
    const w = await world(t);
    if (unavailable === 'lookup denied') w.registry.code = 1;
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
    assert.equal(w.registry.values.size, 1);
    assert.deepEqual(await start(), running);
    assert.deepEqual(await status(), running);
    assert.equal(w.children.length, 1);
    await writeFile(path.join(w.project, 'release-worker'), '');
    assert.deepEqual(await stop(), absent);
    assert.deepEqual(await stop(), absent);
    assert.equal(w.registry.values.size, 0);
    if (unavailable === 'missing directory') await assert.rejects(readdir(w.startup), { code: 'ENOENT' });
  });
}

test('Windows does not trust ambiguous Startup paths when looking for orphans', async t => {
  const w = await world(t);
  const unresolved = path.join(w.startup, '%NOT_DEFINED%');
  await mkdir(unresolved);
  const { startupPath } = await legacy(unresolved, false);
  for (const row of [
    '',
    'Startup REG_BINARY 00',
    'Startup REG_SZ relative',
    w.registry.row + path.sep + '%NOT_DEFINED%',
    'Startup REG_SZ ' + w.startup,
    'Startup REG_SZ ' + w.root + path.sep + '.',
    'Startup REG_SZ ' + w.root + '\r\n    Startup REG_SZ ' + w.startup
  ]) {
    w.registry.row = row;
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
  assert.equal(w.registry.values.size, 0);
  assert.equal(w.resolve.mock.callCount(), 0);
});

test('an unreadable service definition is not treated as a missing legacy shortcut', async t => {
  const w = await world(t);
  const { file } = await legacy(w.startup);
  await rm(file);
  await mkdir(file);
  w.registry.code = 1;
  for (const command of [start, status, stop]) await assert.rejects(command(), { code: 'EISDIR' });
  assert.equal(w.registry.values.size, 0);
  assert.equal(w.resolve.mock.callCount(), 0);
});

test('an orphan invisible during installation cannot start another capture or be removed by a Run stop', async t => {
  const w = await world(t);
  const { file, id, startupPath } = await legacy(w.startup, false);
  w.registry.code = 1;
  const running = await start();
  await waitForFile(path.join(w.project, 'worker-started'));
  const login = realSpawn(process.execPath, withWorkerPreload([worker, 'login', file, id]), {
    stdio: 'ignore',
    env: w.loginEnv
  });
  assert.equal(await exited(login), 0);
  w.registry.code = 0;
  assert.deepEqual(await status(), running);
  assert.deepEqual(await start(), running);
  assert.equal((await readFile(path.join(w.project, 'worker-calls'), 'utf8')).trim().split('\n').length, 1);
  await writeFile(path.join(w.project, 'release-worker'), '');
  await stop();
  assert.equal(w.registry.values.size, 0);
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
  assert.equal(result.startupPath, runKey + '\\' + result.label);
  assert.ok(!('plistPath' in result));
  assert.deepEqual(w.resolve.mock.calls[0]?.arguments, [{ targetOrg: 'dev' }]);
  assert.deepEqual(w.sources.mock.calls[0]?.arguments, [{ targetOrg: username, projectDir: w.project }]);

  const command = w.registry.values.get(result.label);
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
  assert.equal(w.registry.values.size, 0);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.equal(await readFile(savedEvent, 'utf8'), 'stored event');
  assert.doesNotMatch(await readFile(result.logPath, 'utf8'), /do not repeat this row/);
  assert.equal(w.resolve.mock.callCount(), 1);
  w.registry.code = 0;
  assert.equal((await stop()).state, 'absent');

  const stale = realSpawn(process.execPath, withWorkerPreload(loginArgs), { stdio: 'ignore', env: w.loginEnv });
  assert.equal(await exited(stale), 0);
  assert.equal((await readFile(trace, 'utf8')).trim().split('\n').length, 1);
});

test('Windows stops a legacy login worker when only the case of LOCALAPPDATA changed', async t => {
  const w = await world(t);
  const { startupPath, file, id } = await legacy(w.startup);
  w.registry.code = 1;
  w.registry.denied = 'query';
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
  assert.equal(w.registry.values.size, 0);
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
  w.registry.code = 0;
  w.registry.denied = '';
  const installed = await start();
  assert.equal(w.registry.values.size, 1);
  assert.equal(installed.state, 'running');
  assert.deepEqual(await readdir(w.startup), []);
});

test('Windows isolates two services and leaves unrelated and replaced Run entries intact', async t => {
  const w = await world(t);
  const other = ['-o', 'dev-2', '--source', source, '--json'];
  w.registry.values.set('OtherApp', '"Other App" --unrelated');
  const one = await start();
  const two = await start(other);
  assert.notEqual(one.label, two.label);
  assert.equal(w.registry.values.size, 3);
  await writeFile(path.join(w.project, 'release-worker'), '');
  await stop(other);
  assert.equal(w.registry.values.has(two.label), false);
  assert.deepEqual(await status(), one);
  assert.deepEqual(await start(), one);
  const original = w.registry.values.get(one.label);
  assert.ok(original);
  w.registry.values.set(one.label, 'another program');
  for (const command of [start, status, stop]) await assert.rejects(command(), /another installation/);
  assert.equal(w.registry.values.get(one.label), 'another program');
  w.registry.values.set(one.label, original);
  assert.equal((await stop()).state, 'absent');
  assert.deepEqual([...w.registry.values], [['OtherApp', '"Other App" --unrelated']]);
});

test('Windows never replaces a Run value created during preparation', async t => {
  const w = await world(t);
  const absent = await status();
  t.mock.method(core.customLog, 'sources', async () => {
    w.registry.values.set(absent.label, 'do not overwrite');
    return { sources: [ready], issues: [] };
  });
  await assert.rejects(start(), /already exists/);
  await assert.rejects(stop(), /another installation/);
  assert.equal(w.registry.values.get(absent.label), 'do not overwrite');
  assert.equal(w.children.length, 0);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
});

test('a Windows login starts a new worker only while the original Run registration exists', async t => {
  const w = await world(t);
  await writeFile(path.join(w.project, 'budget'), '');
  const installed = await start();
  assert.ok(w.children[0]);
  await exited(w.children[0]);
  const command = w.registry.values.get(installed.label);
  const id = command?.split(' ').at(-1);
  assert.ok(command && id);
  const file = installed.logPath.replace(/\.log$/, '.json');
  w.registry.values.delete(installed.label);
  const outcomes: string[] = [];
  await runWindowsWorker(
    file,
    id,
    async () => assert.fail('captured without registration'),
    value => outcomes.push(value)
  );
  assert.deepEqual(outcomes, ['unregistered']);
  assert.equal((await status()).installed, false);
  w.registry.values.set(installed.label, command);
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
  assert.equal(w.registry.values.size, 1);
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
    assert.equal(w.registry.values.size, 0);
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
  w.registry.missingKey = true;
  w.registry.policy = 'missing';
  w.registry.encoding = 'latin1';
  const absent = await status();
  assert.equal(absent.state, 'absent');
  const current = await start();
  w.registry.type = 'REG_EXPAND_SZ';
  await assert.rejects(stop(), /Cannot verify/);
  assert.equal(w.registry.values.size, 1);
  w.registry.type = 'REG_SZ';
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
  w.registry.denied = 'add';
  t.mock.method(serviceSystem, 'execPath', () => exact, { times: 1 });
  await assert.rejects(start(), /Cannot add/);
  assert.equal(w.registry.values.size, 0);
});

test('Windows respects explicit user Run policy despite an accessible Run key', async t => {
  const w = await world(t);
  w.registry.policy = 'denied';
  await assert.rejects(start(), /Cannot query.+Policies.+permissions.+capture --follow/);
  w.registry.policy = '0x1';
  await assert.rejects(start(), /policy.+DisableCurrentUserRun.+capture --follow/);
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.equal(w.registry.values.size, 0);
  w.registry.policy = '0x0';
  w.registry.code = 1;
  assert.equal((await start()).state, 'running');
  w.registry.policy = '0x1';
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.equal((await stop()).state, 'absent');
  assert.equal(w.registry.values.size, 0);
});

test('Windows reports registry access failures and keeps a failed stop retryable', async t => {
  const w = await world(t);
  const absent = await status();
  w.registry.code = 1;
  w.registry.denied = 'query';
  for (const command of [start, status, stop]) await assert.rejects(command(), /query.+permissions.+capture --follow/);
  assert.equal(w.resolve.mock.callCount(), 0);
  w.registry.denied = 'add';
  await assert.rejects(start(), /add.+permissions.+capture --follow/);
  assert.equal(w.children.length, 0);
  assert.deepEqual(await readdir(path.dirname(absent.logPath)), []);
  assert.deepEqual(await status(), absent);
  w.registry.denied = 'delete';
  const current = await start();
  await assert.rejects(stop(), /delete.+permissions.+capture --follow/);
  assert.deepEqual(await status(), current);
  w.registry.denied = '';
  await writeFile(path.join(w.project, 'release-worker'), '');
  assert.deepEqual(await stop(), absent);
  assert.deepEqual(await stop(), absent);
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
