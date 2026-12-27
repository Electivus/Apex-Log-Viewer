import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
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
import { until, withStreams } from './support/streams.ts';

const pluginRoot = fileURLToPath(new URL('..', import.meta.url));
const config = await Config.load({ root: pluginRoot });
const argv = ['-o', 'dev', '--source', 'app-events', '--json'];
const username = 'example@example.invalid';

const ready: CustomLogSourceInfo = {
  id: 'app-events',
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

const reply = (status: number, stdout = '', stderr = '') => ({
  pid: 0,
  output: [null, stdout, stderr],
  status,
  signal: null,
  stdout,
  stderr
});

async function world(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'alv service '));
  const savedEnv = process.env;
  t.after(async () => {
    process.env = savedEnv;
    await rm(root, { recursive: true, force: true });
    process.exitCode = undefined;
  });
  const home = path.join(root, 'account');
  const authHome = path.join(root, 'auth & keychain');
  process.env = { HOME: authHome, USERPROFILE: authHome };
  const project = path.join(root, 'project & source');
  const nested = path.join(project, 'src');
  await mkdir(nested, { recursive: true });
  await writeFile(path.join(project, 'sfdx-project.json'), '{"packageDirectories":[{"path":"src","default":true}]}');
  const projectRoot = await realpath(project);
  const where = { cwd: nested };
  t.mock.method(serviceSystem, 'platform', () => 'darwin');
  t.mock.method(serviceSystem, 'uid', () => 501);
  t.mock.method(serviceSystem, 'cwd', () => where.cwd);
  t.mock.method(serviceSystem, 'accountHome', () => home);
  t.mock.method(serviceSystem, 'authHome', () => authHome);
  t.mock.method(serviceSystem, 'genericKeychain', () => true);
  if (process.platform !== 'darwin') t.mock.method(serviceSystem, 'plist', (input: string) => input);
  const resolve = t.mock.method(core.org, 'resolve', async () => ({ requested: 'dev', source: 'alias', username }));
  const sources = t.mock.method(core.customLog, 'sources', async () => ({ sources: [ready], issues: [] }));
  const calls: string[][] = [];
  const jobs = new Map<string, 'running' | 'idle' | 'unloading'>();
  const fault = { bootstrap: false, bootout: false, noGui: false, reprobeError: false };
  t.mock.method(serviceSystem, 'launchctl', (args: string[]) => {
    calls.push(args);
    const [op, ref, file] = args;
    assert.ok(ref);
    if (op === 'print') {
      if (fault.reprobeError) return reply(5, '', 'Print failed');
      if (fault.noGui) return reply(112, '', 'Could not find domain');
      switch (jobs.get(ref)) {
        case 'unloading':
          jobs.delete(ref);
          return reply(0, ref + ' = {\n\tstate = SIGTERM\n\tpid = 42\n}');
        case 'running':
          return reply(0, ref + ' = {\n\tstate = running\n\tpid = 42\n}');
        case 'idle':
          return reply(0, ref + ' = {\n\tstate = not running\n\tlast exit code = 1\n}');
        default:
          return reply(113, '', 'Could not find service');
      }
    }
    if (op === 'bootstrap') {
      if (fault.bootstrap) return reply(5, '', 'Bootstrap failed');
      assert.ok(file);
      jobs.set(`${ref}/${path.basename(file, '.plist')}`, 'running');
      return reply(0);
    }
    if (op === 'bootout') {
      if (fault.bootout) return reply(5, '', 'Bootout failed');
      if (jobs.get(ref) === 'running') jobs.set(ref, 'unloading');
      else jobs.delete(ref);
      return reply(0);
    }
    return assert.fail(`Unexpected launchctl call: ${args.join(' ')}`);
  });

  return {
    root,
    home,
    authHome,
    projectRoot,
    where,
    jobs,
    calls,
    fault,
    resolve,
    sources
  };
}

function mac(result: ServiceResult) {
  assert.ok('plistPath' in result);
  return result;
}

const start = (args = argv) => new Start([...args, '--yes'], config).run().then(mac);
const status = (args = argv) => new Status(args, config).run().then(mac);
const stop = (args = argv) => new Stop(args, config).run().then(mac);

test('all commands require explicit nonblank scope; start needs consent; other systems get a foreground fallback', async t => {
  const w = await world(t);
  for (const Command of [Start, Status, Stop]) {
    await assert.rejects(new Command(['--source', 'app-events'], config).run(), /target-org/);
    await assert.rejects(new Command(['-o', 'dev'], config).run(), /source/);
    const consent = Command === Start ? ['--yes'] : [];
    await assert.rejects(new Command(['-o', '  ', '--source', 'app-events', ...consent], config).run(), /nonblank/);
    await assert.rejects(new Command(['-o', 'dev', '--source', '  ', ...consent], config).run(), /nonblank/);
  }
  await assert.rejects(new Start(argv, config).run(), /yes/);
  assert.deepEqual(w.calls, []);
  assert.equal(w.resolve.mock.callCount(), 0);

  w.where.cwd = w.root;
  await assert.rejects(start(), /project/i);
  t.mock.method(serviceSystem, 'platform', () => 'linux');
  for (const Command of [Start, Status, Stop]) {
    await assert.rejects(
      new Command(Command === Start ? [...argv, '--yes'] : argv, config).run(),
      /require macOS.*capture --follow/
    );
  }
  assert.deepEqual(w.calls, []);
  assert.equal(w.resolve.mock.callCount(), 0);
});

async function readDefinition(plistPath: string) {
  const definition =
    process.platform === 'darwin'
      ? execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], { encoding: 'utf8' })
      : await readFile(plistPath, 'utf8');
  return JSON.parse(definition);
}

test('start installs a login job for the canonical project and pins its resolved Salesforce username', async t => {
  const w = await world(t);
  t.mock.method(serviceSystem, 'execPath', () => '/some Node & CLI/bin/node');
  const proxies = {
    HTTP_PROXY: 'http://proxy.example:8080',
    http_proxy: '',
    HTTPS_PROXY: 'https://[::1]:8443/',
    https_proxy: 'http://corp.example:3128',
    NO_PROXY: 'localhost, .internal.example,127.0.0.1:8080,*.example,[::1],10.0.0.0/8',
    no_proxy: ''
  };
  Object.assign(process.env, proxies, {
    NODE_EXTRA_CA_CERTS: './certs/Company & root.pem',
    NODE_USE_SYSTEM_CA: '1',
    NODE_OPTIONS: '--inspect',
    NODE_TLS_REJECT_UNAUTHORIZED: '0',
    ALL_PROXY: 'http://private@proxy.example',
    SF_ACCESS_TOKEN: 'private'
  });

  const service = await start();
  assert.equal(service.state, 'running');
  assert.equal(service.projectRoot, w.projectRoot);
  assert.equal(service.targetOrg, 'dev');
  assert.equal(service.source, 'app-events');
  assert.ok(service.plistPath.startsWith(path.join(w.home, 'Library', 'LaunchAgents') + path.sep));
  assert.ok(service.logPath.startsWith(path.join(w.home, 'Library', 'Logs') + path.sep));
  assert.equal((await stat(service.logPath)).isFile(), true);
  assert.deepEqual(w.resolve.mock.calls[0]?.arguments, [{ targetOrg: 'dev' }]);
  assert.deepEqual(w.sources.mock.calls[0]?.arguments, [{ targetOrg: username, projectDir: w.projectRoot }]);

  assert.deepEqual(await readDefinition(service.plistPath), {
    Label: service.label,
    ProgramArguments: [
      '/some Node & CLI/bin/node',
      await realpath(path.join(pluginRoot, 'bin', 'run.js')),
      'electivus',
      'custom-log',
      'capture',
      '--follow',
      '--service-mode',
      `--target-org=${username}`,
      '--source=app-events'
    ],
    WorkingDirectory: w.projectRoot,
    RunAtLoad: true,
    KeepAlive: { Crashed: true },
    ThrottleInterval: 300,
    StandardOutPath: '/dev/null',
    StandardErrorPath: service.logPath,
    EnvironmentVariables: {
      HOME: w.authHome,
      SF_USE_GENERIC_UNIX_KEYCHAIN: 'true',
      ...proxies,
      NODE_EXTRA_CA_CERTS: path.join(w.where.cwd, 'certs', 'Company & root.pem'),
      NODE_USE_SYSTEM_CA: '1'
    }
  });
  assert.deepEqual(
    w.calls.find(([op]) => op === 'bootstrap'),
    ['bootstrap', 'gui/501', service.plistPath]
  );
});

test('start supports SOCKS proxies and only opts into system trust with 1', async t => {
  const w = await world(t);
  process.env.HTTP_PROXY = '  HTTP://proxy.example:80/  ';
  process.env.http_proxy = 'socks://localhost:1080';
  process.env.HTTPS_PROXY = 'socks5://proxy.example';
  process.env.https_proxy = '';
  process.env.NODE_USE_SYSTEM_CA = '0';
  const service = await start();
  assert.deepEqual((await readDefinition(service.plistPath)).EnvironmentVariables, {
    HOME: w.authHome,
    SF_USE_GENERIC_UNIX_KEYCHAIN: 'true',
    HTTP_PROXY: 'HTTP://proxy.example:80/',
    http_proxy: 'socks://localhost:1080',
    HTTPS_PROXY: 'socks5://proxy.example',
    https_proxy: ''
  });
});

test('unsafe proxy settings fail before Salesforce or installation without printing their values', async t => {
  const w = await world(t);
  for (const [name, value] of [
    ['HTTP_PROXY', 'http://user:private@proxy.example:8080'],
    ['https_proxy', 'https://private@proxy.example'],
    ['http_proxy', 'socks5://proxy.example/private/..'],
    ['HTTPS_PROXY', 'https://proxy.example?token=private'],
    ['http_proxy', 'socks://proxy.example#private'],
    ['HTTP_PROXY', 'private:8080'],
    ['HTTPS_PROXY', 'https://private:0'],
    ['HTTP_PROXY', 'http://private:99999'],
    ['https_proxy', 'ftp://private'],
    ['https_proxy', 'socks5:///private'],
    ['http_proxy', '   '],
    ['NO_PROXY', 'localhost,http://private@proxy.example'],
    ['NODE_EXTRA_CA_CERTS', 'https://private@proxy.example/ca.pem']
  ] as const) {
    process.env[name] = value;
    await assert.rejects(start(), (error: Error) => {
      assert.ok(error.message.includes(name));
      assert.match(error.message, /capture --follow/);
      assert.doesNotMatch(error.message, /private|proxy\.example/);
      return true;
    });
    delete process.env[name];
  }
  assert.equal(w.resolve.mock.callCount(), 0);
  assert.equal(w.sources.mock.callCount(), 0);
  assert.ok(w.calls.every(([op]) => op === 'print'));
  await assert.rejects(stat(path.join(w.home, 'Library', 'LaunchAgents')), { code: 'ENOENT' });
  await assert.rejects(stat(path.join(w.home, 'Library', 'Logs')), { code: 'ENOENT' });
});

test('the CLI names the unsafe variable without exposing credentials in JSON or stderr', async t => {
  await world(t);
  process.env.HTTPS_PROXY = 'https://user:secretMarker@proxy.example:443';
  process.env.https_proxy = '';
  const { out, err } = await withStreams(async () => {
    await assert.rejects(new Start([...argv, '--yes'], config)._run(), { exitCode: 1 });
  });
  assert.match(JSON.parse(out).message, /HTTPS_PROXY.*capture --follow/);
  assert.doesNotMatch(out + err, /secretMarker|proxy\.example/);
});

test('a record source or unavailable event source never installs or starts capture', async t => {
  const w = await world(t);
  for (const source of [
    { ...ready, shape: 'entries' },
    { ...ready, state: 'unavailable' },
    { ...ready, id: 'different-events' }
  ]) {
    t.mock.method(core.customLog, 'sources', async () => ({ sources: [source], issues: [] }));
    await assert.rejects(start(), /not a ready event source/);
    assert.equal((await status()).state, 'absent');
  }
  assert.equal(
    w.calls.some(([op]) => op === 'bootstrap'),
    false
  );
});

test('nested directory, offline status and repeated start refer to the same job without replacing it', async t => {
  const w = await world(t);
  const [created, concurrent] = await Promise.all([start(), start()]);
  assert.equal(created.label, concurrent.label);
  assert.equal(w.calls.filter(([op]) => op === 'bootstrap').length, 1);
  const job = `gui/501/${created.label}`;

  t.mock.method(core.org, 'resolve', () => assert.fail('Do not resolve the alias again.'));
  t.mock.method(core.customLog, 'sources', () => assert.fail('Do not inspect Salesforce sources.'));
  w.where.cwd = w.projectRoot;
  process.env.HTTPS_PROXY = 'http://private@proxy.example';
  const result = await status();
  assert.deepEqual(result, { ...created, state: 'running', pid: 42 });
  assert.deepEqual(await start(), result);
  assert.equal((await status(['-o', 'Dev', '--source', 'app-events', '--json'])).state, 'absent');
  assert.equal((await status(['-o', 'dev', '--source', 'other-events', '--json'])).state, 'absent');
  w.jobs.set(job, 'idle');
  assert.equal((await status()).state, 'idle');
  assert.deepEqual(await start(), {
    projectRoot: created.projectRoot,
    targetOrg: created.targetOrg,
    source: created.source,
    label: created.label,
    plistPath: created.plistPath,
    logPath: created.logPath,
    state: 'idle',
    installed: true,
    lastExitCode: 1
  });
  assert.equal(w.calls.filter(([op]) => op === 'bootstrap').length, 1);
  const stored = path.join(w.projectRoot, 'apexlogs');
  await mkdir(stored);
  await writeFile(path.join(stored, 'record'), 'stored events');
  assert.equal((await stop()).state, 'absent');
  assert.deepEqual(
    w.calls.find(([op]) => op === 'bootout'),
    ['bootout', job]
  );
  assert.equal((await stop()).state, 'absent');
  await assert.rejects(stat(created.plistPath), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(stored, 'record'), 'utf8'), 'stored events');
  assert.equal((await stat(created.logPath)).isFile(), true);
});

test('stop cannot report absence while start validates the same macOS job', async t => {
  const w = await world(t);
  let resume = () => {};
  const validation = new Promise<void>(resolve => (resume = resolve));
  w.resolve.mock.mockImplementation(async () => {
    await validation;
    return { requested: 'dev', source: 'alias', username };
  });
  const starting = start();
  try {
    await until(() => w.resolve.mock.callCount() === 1);
    assert.equal((await status()).state, 'absent');
    assert.equal((await stop(['-o', 'dev', '--source', 'other-events', '--json'])).state, 'absent');
    await assert.rejects(stop(), /Another command is changing/);
  } finally {
    resume();
    assert.equal((await starting).state, 'running');
  }
  assert.equal((await stop()).state, 'absent');
});

test('stop waits for launchd to finish unloading a running service', async t => {
  await world(t);
  await start();
  const result = await stop();
  assert.equal(result.state, 'absent');
  assert.equal(result.installed, false);
});

test('failed bootstrap rolls back the login definition and a later start can retry', async t => {
  const w = await world(t);
  const before = await status();
  w.fault.bootstrap = true;
  await assert.rejects(start(), /launchctl bootstrap failed.*Bootstrap failed/);
  await assert.rejects(stat(before.plistPath), { code: 'ENOENT' });
  assert.equal((await status()).state, 'absent');
  w.fault.bootstrap = false;
  t.mock.method(serviceSystem, 'genericKeychain', () => false);
  const result = await start();
  assert.equal(result.state, 'running');
  assert.doesNotMatch(await readFile(result.plistPath, 'utf8'), /SF_USE_GENERIC_UNIX_KEYCHAIN/);
});

test('bootout failure retains the definition for retry; no GUI permits local removal', async t => {
  const w = await world(t);
  const result = await start();
  w.fault.bootout = true;
  await assert.rejects(stop(), /launchctl bootout failed.*Bootout failed/);
  assert.equal((await stat(result.plistPath)).isFile(), true);
  assert.equal((await status()).state, 'running');
  w.jobs.clear();
  w.fault.noGui = true;
  assert.equal((await status()).state, 'unloaded');
  assert.equal((await stop()).state, 'absent');
  await assert.rejects(stat(result.plistPath), { code: 'ENOENT' });
  const resolveCalls = w.resolve.mock.callCount();
  await assert.rejects(start(), /launchctl print failed.*Could not find domain/);
  assert.equal(w.resolve.mock.callCount(), resolveCalls);
});

test('an unexpected print failure does not let stop delete a possibly registered job', async t => {
  const w = await world(t);
  const service = await start();
  w.fault.reprobeError = true;
  await assert.rejects(stop(), /launchctl print failed.*Print failed/);
  assert.equal((await stat(service.plistPath)).isFile(), true);
  assert.equal(
    w.calls.some(([op]) => op === 'bootout'),
    false
  );
});

test('status exposes the service result via the standard sf JSON document', async t => {
  await world(t);
  const { out, err } = await withStreams(() => new Status(argv, config)._run());
  assert.deepEqual(JSON.parse(out), { status: 0, result: await status(), warnings: [] });
  assert.equal(err, '');
});
