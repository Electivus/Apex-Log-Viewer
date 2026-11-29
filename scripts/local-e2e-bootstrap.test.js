const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertSupportedNode, bootstrapLocalE2e } = require('./local-e2e-bootstrap');

test('selected Node follows the pinned LTS major and minimum release', () => {
  for (const version of ['24.15.0', '24.15.1', '24.21.0']) {
    assert.doesNotThrow(() => assertSupportedNode(version, '24.15.0'));
  }
  for (const version of ['26.8.2', '22.21.0', '24.14.9', '24.21.0-nightly']) {
    assert.throws(() => assertSupportedNode(version, '24.15.0'), /requires Node 24.x at least 24.15.0/);
  }
  assert.throws(() => assertSupportedNode('24.21.0', '24'), /complete Node version in .nvmrc/);
});

function fixture(t, platform = 'linux') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-local-bootstrap-'));
  const config = path.join(
    home,
    '.config',
    'electivus',
    'apex-log-viewer',
    platform === 'darwin' ? 'e2e-macos.sh' : 'e2e.sh'
  );
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '# operator configuration\n', { mode: 0o600 });
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, config };
}

for (const selectedPnpm of [true, false]) {
  test(
    `Linux launcher preserves the selected Node and uses ${selectedPnpm ? 'selected' : 'fallback'} pnpm`,
    { skip: process.platform !== 'linux' },
    t => {
      const { home, config } = fixture(t);
      const scripts = path.join(home, 'checkout', 'scripts');
      const runtimeBin = path.join(home, 'selected runtime', 'bin');
      const localBin = path.join(home, '.local', 'bin');
      const toolsBin = path.join(home, 'tools');
      const sfCache = path.join(home, 'sf-cache');
      for (const directory of [scripts, runtimeBin, localBin, toolsBin, path.join(sfCache, 'bin')]) {
        fs.mkdirSync(directory, { recursive: true });
      }
      const executable = (file, content) => fs.writeFileSync(file, content, { mode: 0o755 });
      const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
      executable(
        path.join(runtimeBin, 'node'),
        `#!/bin/sh\nexport ALV_TEST_SELECTED_NODE=1\nexec ${quote(process.execPath)} "$@"\n`
      );
      // A user-tool fallback must not override the caller's runtime selection.
      executable(path.join(localBin, 'node'), '#!/bin/sh\nexit 97\n');
      executable(path.join(localBin, 'pnpm'), '#!/bin/sh\nprintf fallback-pnpm\n');
      if (selectedPnpm) executable(path.join(runtimeBin, 'pnpm'), '#!/bin/sh\nprintf selected-pnpm\n');
      fs.symlinkSync('/usr/bin/dirname', path.join(toolsBin, 'dirname'));
      fs.copyFileSync(path.join(__dirname, 'run-wsl-e2e.sh'), path.join(scripts, 'run-wsl-e2e.sh'));
      fs.symlinkSync(path.join(__dirname, 'local-e2e-bootstrap.js'), path.join(scripts, 'local-e2e-bootstrap.js'));
      fs.writeFileSync(config, 'export SF_SCRATCH_POOL_NAME=test-pool\n');
      executable(path.join(sfCache, 'bin', 'sf'), '#!/bin/sh\nexit 0\n');
      fs.writeFileSync(
        path.join(scripts, 'setup-salesforce-cli.mjs'),
        'export const resolveSalesforceCliCacheConfig = () => ({cacheDir: process.env.SALESFORCE_CLI_CACHE_ROOT});\n' +
          'export const resolveSalesforceCliBinPath = cacheDir => `${cacheDir}/bin/sf`;\n'
      );
      // Stub only JWT/network work; run the real launcher, version guard and child.
      fs.writeFileSync(
        path.join(scripts, 'devhub-local.js'),
        'const {spawnSync} = require("node:child_process");\n' +
          'const args = process.argv.slice(process.argv.indexOf("--") + 1);\n' +
          'process.exit(spawnSync(args[0], args.slice(1), {stdio: "inherit"}).status ?? 1);\n'
      );
      const result = spawnSync(
        '/bin/bash',
        [
          path.join(scripts, 'run-wsl-e2e.sh'),
          'run',
          '--',
          'node',
          '-e',
          'console.log(JSON.stringify({selectedNode: process.env.ALV_TEST_SELECTED_NODE, ' +
            'pnpm: require("node:child_process").execFileSync("pnpm", {encoding: "utf8"})}));'
        ],
        {
          env: {
            HOME: home,
            PATH: `${runtimeBin}:${toolsBin}`,
            SALESFORCE_CLI_CACHE_ROOT: sfCache
          },
          encoding: 'utf8',
          timeout: 10000
        }
      );
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      assert.deepEqual(JSON.parse(result.stdout), {
        selectedNode: '1',
        pnpm: selectedPnpm ? 'selected-pnpm' : 'fallback-pnpm'
      });
    }
  );
}

test(
  'Linux ui launcher hides VS Code on Xvfb unless asked to show it on the DISPLAY',
  { skip: process.platform !== 'linux' },
  t => {
    const { home, config } = fixture(t);
    const scripts = path.join(home, 'checkout', 'scripts');
    const toolsBin = path.join(home, 'tools');
    const sfCache = path.join(home, 'sf-cache');
    for (const directory of [scripts, toolsBin, path.join(sfCache, 'bin')]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    const executable = (file, content) => fs.writeFileSync(file, content, { mode: 0o755 });
    const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
    fs.copyFileSync(path.join(__dirname, 'run-wsl-e2e.sh'), path.join(scripts, 'run-wsl-e2e.sh'));
    fs.copyFileSync(path.join(__dirname, 'e2e-display.js'), path.join(scripts, 'e2e-display.js'));
    fs.copyFileSync(path.join(__dirname, 'env-flag.js'), path.join(scripts, 'env-flag.js'));
    fs.symlinkSync(path.join(__dirname, 'local-e2e-bootstrap.js'), path.join(scripts, 'local-e2e-bootstrap.js'));
    fs.writeFileSync(config, 'export SF_SCRATCH_POOL_NAME=test-pool\n');
    executable(path.join(sfCache, 'bin', 'sf'), '#!/bin/sh\nexit 0\n');
    executable(path.join(toolsBin, 'node'), `#!/bin/sh\nexec ${quote(process.execPath)} "$@"\n`);
    executable(path.join(toolsBin, 'xvfb-run'), '#!/bin/sh\nprintf xvfb-run,\nshift 3\nexec "$@"\n');
    fs.writeFileSync(
      path.join(scripts, 'setup-salesforce-cli.mjs'),
      'export const resolveSalesforceCliCacheConfig = () => ({cacheDir: process.env.SALESFORCE_CLI_CACHE_ROOT});\n' +
        'export const resolveSalesforceCliBinPath = cacheDir => `${cacheDir}/bin/sf`;\n'
    );
    // Stub only JWT/network work: report what the launcher would run.
    fs.writeFileSync(
      path.join(scripts, 'devhub-local.js'),
      'console.log(JSON.stringify({args: process.argv.slice(2), xvfbRan: process.env.__ALV_XVFB_RAN}));\n'
    );
    const run = extraEnv => {
      const result = spawnSync('/bin/bash', [path.join(scripts, 'run-wsl-e2e.sh'), 'ui', '--grep', 'viewer'], {
        env: { HOME: home, PATH: `${toolsBin}:/usr/bin:/bin`, SALESFORCE_CLI_CACHE_ROOT: sfCache, ...extraEnv },
        encoding: 'utf8',
        timeout: 10000
      });
      assert.equal(result.status, 0, result.stderr || result.error?.message);
      return result.stdout;
    };
    const command = ['run', '--', 'corepack', 'pnpm', 'run', 'test:e2e', '--grep', 'viewer'];
    const hidden = `xvfb-run,${JSON.stringify({ args: command, xvfbRan: '1' })}\n`;
    assert.equal(run({}), hidden);
    assert.equal(run({ DISPLAY: ':0' }), hidden);
    assert.equal(run({ ALV_E2E_SHOW_VSCODE: '1' }), hidden);
    assert.equal(run({ DISPLAY: ':0', ALV_E2E_SHOW_VSCODE: '1' }), `${JSON.stringify({ args: command })}\n`);
  }
);

test('macOS GUI bootstrap uses the native launcher without Xvfb or another package build', async t => {
  const { home } = fixture(t, 'darwin');
  const entrypoint = path.join(__dirname, 'run-playwright-e2e.js');
  const args = ['--grep', 'viewer $HOME; echo wrong'];
  const result = await bootstrapLocalE2e(
    { entrypoint, args, gui: true },
    {
      home,
      env: {},
      platform: 'darwin',
      spawnImpl(file, argv) {
        assert.equal(file, 'bash');
        assert.deepEqual(argv, [path.join(__dirname, 'run-macos-e2e.sh'), 'run', '--', 'node', entrypoint, ...args]);
        const child = new EventEmitter();
        process.nextTick(() => child.emit('close', 37, null));
        return child;
      }
    }
  );
  assert.deepEqual(result, { code: 37, signal: null });
});

test(
  'macOS launcher loads scoped settings, isolates the browser and preserves literal arguments and exit status',
  { skip: process.platform === 'win32' },
  async t => {
    const { home, config } = fixture(t, 'darwin');
    const scripts = path.join(home, 'checkout', 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'run-macos-e2e.sh'), path.join(scripts, 'run-macos-e2e.sh'));
    fs.writeFileSync(path.join(scripts, 'local-e2e-bootstrap.js'), 'exports.assertSupportedNode = () => {};\n');
    fs.writeFileSync(
      path.join(scripts, 'devhub-local.js'),
      'console.log(JSON.stringify({args: process.argv.slice(2), sf: process.env.SF_CLI_BIN_PATH, ' +
        'workers: process.env.PLAYWRIGHT_WORKERS, cdp: process.env.PLAYWRIGHT_MCP_CDP_ENDPOINT, ' +
        'electron: process.env.ELECTRON_RUN_AS_NODE})); process.exit(37);\n'
    );
    const { writeMacOSNodeWrapper } = await import('./setup-salesforce-cli.mjs');
    const sfBinPath = path.join(home, 'cli-cache', 'bin', 'sf');
    fs.mkdirSync(path.dirname(sfBinPath), { recursive: true });
    fs.writeFileSync(sfBinPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const wrapperPath = writeMacOSNodeWrapper({
      nodePath: process.execPath,
      sfBinPath,
      wrapperPath: path.join(home, 'runtime', 'alv-sf-node', 'sf')
    });
    const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
    fs.writeFileSync(
      config,
      `export PATH=${quote(path.dirname(process.execPath))}:"$PATH"\nexport ALV_SF_BIN_PATH=${quote(wrapperPath)}\n`
    );
    const args = ['node', 'test with spaces.js', '$HOME; echo wrong'];
    const result = spawnSync('/bin/bash', [path.join(scripts, 'run-macos-e2e.sh'), 'run', '--', ...args], {
      env: {
        HOME: home,
        PATH: '/usr/bin:/bin',
        PLAYWRIGHT_MCP_CDP_ENDPOINT: 'http://operator-browser',
        ELECTRON_RUN_AS_NODE: '1'
      },
      encoding: 'utf8',
      timeout: 10000
    });
    assert.equal(result.status, 37, result.stderr || result.error?.message);
    assert.deepEqual(JSON.parse(result.stdout), { args: ['run', '--', ...args], sf: wrapperPath, workers: '1' });
    const symlinkPath = path.join(home, 'symlink', 'alv-sf-node', 'sf');
    fs.mkdirSync(path.dirname(symlinkPath), { recursive: true });
    fs.symlinkSync(sfBinPath, symlinkPath);
    const nonExecutablePath = path.join(home, 'non-executable', 'alv-sf-node', 'sf');
    fs.mkdirSync(path.dirname(nonExecutablePath), { recursive: true });
    fs.writeFileSync(nonExecutablePath, fs.readFileSync(wrapperPath), { mode: 0o600 });
    for (const candidate of [sfBinPath, 'relative-sf', symlinkPath, nonExecutablePath]) {
      fs.appendFileSync(config, `export ALV_SF_BIN_PATH=${quote(candidate)}\n`);
      const invalid = spawnSync('/bin/bash', [path.join(scripts, 'run-macos-e2e.sh'), 'verify'], {
        env: { HOME: home, PATH: '/usr/bin:/bin' },
        encoding: 'utf8',
        timeout: 10000
      });
      assert.equal(invalid.status, 1, `Must reject ${candidate} before JWT verification`);
      assert.equal(invalid.stdout, '', 'Must not start the JWT wrapper');
      assert.match(invalid.stderr, /generated executable alv-sf-node\/sf wrapper/);
    }
  }
);

test('configured GUI bootstrap forwards literal arguments and the child exit code without another package build', async t => {
  const { home } = fixture(t);
  const args = ['--grep', 'viewer $HOME; echo wrong', 'test with spaces.e2e.spec.ts'];
  const env = { NODE_USE_SYSTEM_CA: '1' };
  const entrypoint = path.join(__dirname, 'run-playwright-e2e.js');
  let invocation;
  const result = await bootstrapLocalE2e(
    { entrypoint, args, gui: true },
    {
      home,
      env,
      platform: 'linux',
      spawnImpl(file, argv, options) {
        invocation = { file, argv, options };
        const child = new EventEmitter();
        process.nextTick(() => child.emit('close', 37, null));
        return child;
      }
    }
  );
  assert.deepEqual(result, { code: 37, signal: null });
  assert.equal(invocation.file, 'bash');
  assert.deepEqual(invocation.argv, [
    path.join(__dirname, 'run-wsl-e2e.sh'),
    'run',
    '--',
    'xvfb-run',
    '-a',
    '-s',
    '-screen 0 1280x1024x24',
    'node',
    entrypoint,
    ...args
  ]);
  assert.equal(invocation.options.cwd, path.join(__dirname, '..'));
  // The marker stops the runner inside xvfb-run from wrapping itself in a second display.
  assert.deepEqual(invocation.options.env, { ...env, __ALV_XVFB_RAN: '1' });
  assert.equal(invocation.options.stdio, 'inherit');
});

test('configured GUI bootstrap shows VS Code on the current DISPLAY only when asked', async t => {
  const { home } = fixture(t);
  const entrypoint = path.join(__dirname, 'run-playwright-e2e.js');
  const invocations = [];
  const run = env =>
    bootstrapLocalE2e(
      { entrypoint, gui: true },
      {
        home,
        env,
        platform: 'linux',
        spawnImpl(file, argv, options) {
          invocations.push({ argv, env: options.env });
          const child = new EventEmitter();
          process.nextTick(() => child.emit('close', 0, null));
          return child;
        }
      }
    );
  const shown = { DISPLAY: ':0', ALV_E2E_SHOW_VSCODE: '1' };
  await run(shown);
  await run({ DISPLAY: ':0' });
  await run({ ALV_E2E_SHOW_VSCODE: '1' });
  const launcher = [path.join(__dirname, 'run-wsl-e2e.sh'), 'run', '--'];
  const xvfb = ['xvfb-run', '-a', '-s', '-screen 0 1280x1024x24'];
  assert.deepEqual(invocations[0], { argv: [...launcher, 'node', entrypoint], env: shown });
  assert.deepEqual(invocations[1].argv, [...launcher, ...xvfb, 'node', entrypoint]);
  assert.deepEqual(invocations[2].argv, [...launcher, ...xvfb, 'node', entrypoint]);
});

test('CLI bootstrap supports XDG configuration and preserves a child signal without starting Xvfb', async t => {
  const { home, config } = fixture(t);
  const xdgConfigHome = path.join(home, 'operator config');
  const destination = path.join(xdgConfigHome, 'electivus', 'apex-log-viewer', 'e2e.sh');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.renameSync(config, destination);
  const entrypoint = path.join(__dirname, 'run-playwright-cli-e2e.js');
  const result = await bootstrapLocalE2e(
    { entrypoint },
    {
      home,
      platform: 'linux',
      env: { XDG_CONFIG_HOME: xdgConfigHome },
      spawnImpl(_file, argv) {
        assert.deepEqual(argv.slice(1), ['run', '--', 'node', entrypoint]);
        const child = new EventEmitter();
        process.nextTick(() => child.emit('close', null, 'SIGTERM'));
        return child;
      }
    }
  );
  assert.deepEqual(result, { code: null, signal: 'SIGTERM' });
});

for (const [name, overrides, args] of [
  ['CI', { env: { CI: 'true' } }],
  ['GitHub Actions', { env: { GITHUB_ACTIONS: 'true' } }],
  ['Windows', { platform: 'win32' }],
  ['partial JWT', { env: { SF_DEVHUB_CLIENT_ID: 'explicit-client' } }],
  ['file JWT input', { env: { SF_DEVHUB_PRIVATE_KEY_FILE: '/private/key.pem' } }],
  ['explicit Dev Hub alias', { env: { SF_DEVHUB_ALIAS: 'host-alias' } }],
  ['legacy auth URL', { env: { SF_DEVHUB_AUTH_URL: 'explicit-legacy-input' } }],
  ['legacy SFDX auth URL', { env: { SFDX_AUTH_URL: 'explicit-legacy-input' } }],
  ['help', {}, ['--help']],
  ['test listing', {}, ['--list']],
  ['custom configuration', {}, ['--config=playwright.docs.config.ts']],
  ['separate custom configuration', {}, ['--config', 'playwright.docs.config.ts']]
]) {
  for (const platform of ['linux', 'darwin'])
    test(`${platform}: ${name} never starts operator authentication or reads local shell configuration`, async t => {
      const { home } = fixture(t, platform);
      assert.equal(
        await bootstrapLocalE2e(
          { entrypoint: __filename, args },
          {
            home,
            platform,
            env: {},
            ...overrides,
            spawnImpl() {
              throw new Error('Must not start local authentication');
            }
          }
        ),
        undefined
      );
    });
}

test('the JWT supplied by the verified wrapper prevents recursive bootstrap', async t => {
  const { home } = fixture(t);
  const env = {
    SF_DEVHUB_CLIENT_ID: 'client',
    SF_DEVHUB_USERNAME: 'operator@example.com',
    SF_DEVHUB_LOGIN_URL: 'https://login.salesforce.com',
    SF_DEVHUB_PRIVATE_KEY_FILE: '/private/active-key.pem'
  };
  assert.equal(
    await bootstrapLocalE2e(
      { entrypoint: __filename },
      {
        home,
        platform: 'linux',
        env,
        spawnImpl() {
          throw new Error('Recursive authentication');
        }
      }
    ),
    undefined
  );
});

for (const env of [{ CI: 'false' }, { CI: '0' }, { CI: ' FALSE ' }, { GITHUB_ACTIONS: 'false' }]) {
  test(`false CI flags permit configured local authentication: ${JSON.stringify(env)}`, async t => {
    const { home } = fixture(t);
    const result = await bootstrapLocalE2e(
      { entrypoint: __filename },
      {
        home,
        platform: 'linux',
        env,
        spawnImpl() {
          const child = new EventEmitter();
          process.nextTick(() => child.emit('close', 0, null));
          return child;
        }
      }
    );
    assert.deepEqual(result, { code: 0, signal: null });
  });
}

test('an unconfigured machine retains the existing runner behavior', async t => {
  const { home, config } = fixture(t);
  fs.unlinkSync(config);
  assert.equal(
    await bootstrapLocalE2e(
      { entrypoint: __filename },
      {
        home,
        platform: 'linux',
        env: {},
        spawnImpl() {
          throw new Error('Unexpected local authentication');
        }
      }
    ),
    undefined
  );
});

test('bootstrap startup errors do not forward process details', async t => {
  const { home } = fixture(t);
  await assert.rejects(
    bootstrapLocalE2e(
      { entrypoint: __filename },
      {
        home,
        platform: 'linux',
        env: {},
        spawnImpl() {
          const child = new EventEmitter();
          process.nextTick(() => child.emit('error', new Error('sensitive process details')));
          return child;
        }
      }
    ),
    { message: 'Cannot start the configured local E2E environment.' }
  );
});
