const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  buildInvocation,
  ensureBuildArtifacts,
  findMissingBuildArtifacts,
  requiredBuildArtifacts,
  resolvePlaywrightEnv,
  resolvePlaywrightInvocation
} = require('./run-playwright-e2e');

function createTempRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'alv-run-playwright-e2e-'));
}

function cleanupTempRepo(repoRoot) {
  fs.rmSync(repoRoot, { recursive: true, force: true });
}

function writeArtifacts(repoRoot, artifactPaths) {
  for (const relativePath of artifactPaths) {
    const absolutePath = path.join(repoRoot, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, '// test artifact\n', 'utf8');
  }
}

test('findMissingBuildArtifacts reports the missing build outputs', () => {
  const repoRoot = createTempRepo();
  try {
    writeArtifacts(repoRoot, ['apps/vscode-extension/dist/extension.js', 'apps/vscode-extension/media/main.js']);

    assert.deepEqual(findMissingBuildArtifacts(repoRoot), [
      'apps/vscode-extension/media/webview.css',
      'apps/vscode-extension/media/tail.js',
      'apps/vscode-extension/media/logViewer.js',
      'apps/vscode-extension/media/executionMap.js',
      'apps/vscode-extension/media/debugFlags.js'
    ]);
  } finally {
    cleanupTempRepo(repoRoot);
  }
});

test('ensureBuildArtifacts skips pnpm run build when all required outputs already exist', async () => {
  const repoRoot = createTempRepo();
  try {
    writeArtifacts(repoRoot, requiredBuildArtifacts);

    let spawnCalls = 0;
    await ensureBuildArtifacts(repoRoot, {
      spawnImpl() {
        spawnCalls += 1;
        return new EventEmitter();
      }
    });

    assert.equal(spawnCalls, 0);
  } finally {
    cleanupTempRepo(repoRoot);
  }
});

test('ensureBuildArtifacts runs pnpm run build when required outputs are missing', async () => {
  const repoRoot = createTempRepo();
  try {
    let recordedCall;

    await ensureBuildArtifacts(repoRoot, {
      spawnImpl(command, args, options) {
        recordedCall = { command, args, options };
        const child = new EventEmitter();
        process.nextTick(() => child.emit('exit', 0, null));
        return child;
      }
    });

    assert.ok(recordedCall);
    assert.equal(recordedCall.command, buildInvocation.command);
    assert.deepEqual(recordedCall.args, buildInvocation.args);
    assert.equal(recordedCall.options.cwd, repoRoot);
    assert.equal(recordedCall.options.stdio, 'inherit');
  } finally {
    cleanupTempRepo(repoRoot);
  }
});

test('package execution rebuilds existing outputs after runtime bootstrap', async () => {
  const repoRoot = createTempRepo();
  try {
    writeArtifacts(repoRoot, requiredBuildArtifacts);
    let builds = 0;
    await ensureBuildArtifacts(repoRoot, {
      force: true,
      spawnImpl(command, args) {
        builds += 1;
        assert.equal(command, buildInvocation.command);
        assert.deepEqual(args, buildInvocation.args);
        const child = new EventEmitter();
        process.nextTick(() => child.emit('exit', 0, null));
        return child;
      }
    });
    assert.equal(builds, 1);
  } finally {
    cleanupTempRepo(repoRoot);
  }
});

test('ensureBuildArtifacts starts the Windows pnpm shim through cmd.exe with each argument escaped', () => {
  const probe = `
    const childProcess = require('node:child_process');
    const { EventEmitter } = require('node:events');
    const calls = [];
    childProcess.spawn = (file, args, options) => {
      calls.push({ file, args, verbatim: !!options.windowsVerbatimArguments });
      const child = new EventEmitter();
      process.nextTick(() => child.emit('exit', 0, null));
      return child;
    };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    process.env.comspec = 'C:\\\\Windows\\\\System32\\\\cmd.exe';
    console.log = () => {};
    require(${JSON.stringify(require.resolve('./run-playwright-e2e'))})
      .ensureBuildArtifacts(process.cwd(), { force: true })
      .then(() => process.stdout.write(JSON.stringify(calls)));
  `;
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', probe], {
    encoding: 'utf8',
    env: { PATH: '' }
  });
  assert.equal(result.status, 0, result.stderr);

  assert.deepEqual(JSON.parse(result.stdout), [
    {
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/e:on', '/v:off', '/s', '/c', '""pnpm" ^"run^" ^"build:vscode^""'],
      verbatim: true
    }
  ]);
});

test('extension E2E builds the extension host and webviews without the Salesforce CLI plugin', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const script = buildInvocation.args.at(-1);

  assert.equal(scripts[script], 'pnpm run build:extension && pnpm run build:webview');
});

test('resolvePlaywrightInvocation defaults to two retries for three total E2E attempts', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  delete process.env.PLAYWRIGHT_RETRIES;

  try {
    const invocation = resolvePlaywrightInvocation(['--grep', 'smoke']);

    assert.deepEqual(invocation.args.slice(0, 5), [
      require.resolve('@playwright/test/cli'),
      'test',
      '--retries=2',
      '--grep',
      'smoke'
    ]);
  } finally {
    if (originalRetries === undefined) {
      delete process.env.PLAYWRIGHT_RETRIES;
    } else {
      process.env.PLAYWRIGHT_RETRIES = originalRetries;
    }
  }
});

test('resolvePlaywrightInvocation includes a retries override when PLAYWRIGHT_RETRIES is set', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  process.env.PLAYWRIGHT_RETRIES = '0';

  try {
    const invocation = resolvePlaywrightInvocation(['--grep', 'smoke']);

    assert.deepEqual(invocation.args.slice(0, 5), [
      require.resolve('@playwright/test/cli'),
      'test',
      '--retries=0',
      '--grep',
      'smoke'
    ]);
  } finally {
    if (originalRetries === undefined) {
      delete process.env.PLAYWRIGHT_RETRIES;
    } else {
      process.env.PLAYWRIGHT_RETRIES = originalRetries;
    }
  }
});

test('resolvePlaywrightInvocation shuffles the order with the PLAYWRIGHT_SHUFFLE seed', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  const originalShuffle = process.env.PLAYWRIGHT_SHUFFLE;
  process.env.PLAYWRIGHT_RETRIES = '0';
  process.env.PLAYWRIGHT_SHUFFLE = '42';

  try {
    const invocation = resolvePlaywrightInvocation(['--', 'test/e2e/specs/openLogViewer.e2e.spec.ts']);

    assert.deepEqual(invocation.args.slice(1), [
      'test',
      '--retries=0',
      '--shuffle=42',
      'test/e2e/specs/openLogViewer.e2e.spec.ts'
    ]);
  } finally {
    for (const [name, value] of [
      ['PLAYWRIGHT_RETRIES', originalRetries],
      ['PLAYWRIGHT_SHUFFLE', originalShuffle]
    ]) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});

test('resolvePlaywrightInvocation includes a shard override when PLAYWRIGHT_SHARD is set', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  const originalShard = process.env.PLAYWRIGHT_SHARD;
  process.env.PLAYWRIGHT_RETRIES = '0';
  process.env.PLAYWRIGHT_SHARD = '2/3';

  try {
    const invocation = resolvePlaywrightInvocation(['--grep', 'smoke']);

    assert.deepEqual(invocation.args.slice(0, 6), [
      require.resolve('@playwright/test/cli'),
      'test',
      '--retries=0',
      '--shard=2/3',
      '--grep',
      'smoke'
    ]);
  } finally {
    if (originalRetries === undefined) {
      delete process.env.PLAYWRIGHT_RETRIES;
    } else {
      process.env.PLAYWRIGHT_RETRIES = originalRetries;
    }
    if (originalShard === undefined) {
      delete process.env.PLAYWRIGHT_SHARD;
    } else {
      process.env.PLAYWRIGHT_SHARD = originalShard;
    }
  }
});

test('resolvePlaywrightInvocation rejects invalid PLAYWRIGHT_SHARD values', () => {
  const originalShard = process.env.PLAYWRIGHT_SHARD;
  process.env.PLAYWRIGHT_SHARD = '0/2';

  try {
    assert.throws(
      () => resolvePlaywrightInvocation([]),
      /PLAYWRIGHT_SHARD must satisfy 1 <= current <= total, got '0\/2'/
    );
  } finally {
    if (originalShard === undefined) {
      delete process.env.PLAYWRIGHT_SHARD;
    } else {
      process.env.PLAYWRIGHT_SHARD = originalShard;
    }
  }
});

test('resolvePlaywrightInvocation lets an explicit shard arg override PLAYWRIGHT_SHARD', () => {
  const originalShard = process.env.PLAYWRIGHT_SHARD;
  process.env.PLAYWRIGHT_SHARD = '1/2';

  try {
    const invocation = resolvePlaywrightInvocation(['--shard=2/2']);

    assert.deepEqual(
      invocation.args.filter(arg => String(arg).startsWith('--shard')),
      ['--shard=2/2']
    );
  } finally {
    if (originalShard === undefined) {
      delete process.env.PLAYWRIGHT_SHARD;
    } else {
      process.env.PLAYWRIGHT_SHARD = originalShard;
    }
  }
});

test('resolvePlaywrightInvocation rejects invalid PLAYWRIGHT_RETRIES values', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  process.env.PLAYWRIGHT_RETRIES = 'abc';

  try {
    assert.throws(
      () => resolvePlaywrightInvocation([]),
      /PLAYWRIGHT_RETRIES must be a non-negative integer, got 'abc'/
    );
  } finally {
    if (originalRetries === undefined) {
      delete process.env.PLAYWRIGHT_RETRIES;
    } else {
      process.env.PLAYWRIGHT_RETRIES = originalRetries;
    }
  }
});

test('resolvePlaywrightEnv exports the current Node runtime for the extension runner', () => {
  const env = resolvePlaywrightEnv(
    { EXISTING: '1', SF_CLI_NODE_PATH: '/opt/salesforce-node/bin/node' },
    '/opt/project-node/bin/node'
  );

  assert.equal(env.EXISTING, '1');
  assert.equal(env.SF_CLI_NODE_PATH, '/opt/salesforce-node/bin/node');
  assert.equal(env.ALV_NODE_BIN_PATH, '/opt/project-node/bin/node');
});

test('resolvePlaywrightEnv preserves an explicit extension runner Node runtime', () => {
  const env = resolvePlaywrightEnv(
    { ALV_NODE_BIN_PATH: '/custom/node', SF_CLI_NODE_PATH: '/opt/salesforce-node/bin/node' },
    '/opt/project-node/bin/node'
  );

  assert.equal(env.ALV_NODE_BIN_PATH, '/custom/node');
  assert.equal(env.SF_CLI_NODE_PATH, '/opt/salesforce-node/bin/node');
});

test('resolvePlaywrightInvocation drops the leading -- that pnpm run forwards, so a spec filter still applies', () => {
  const originalRetries = process.env.PLAYWRIGHT_RETRIES;
  process.env.PLAYWRIGHT_RETRIES = '0';

  try {
    const spec = 'test/e2e/specs/openLogViewer.e2e.spec.ts';
    const invocation = resolvePlaywrightInvocation(['--', spec, '--grep', 'smoke']);

    assert.deepEqual(invocation.args.slice(1), ['test', '--retries=0', spec, '--grep', 'smoke']);
    assert.ok(!invocation.args.includes('--'));
    assert.deepEqual(resolvePlaywrightInvocation([spec]).args.slice(1), ['test', '--retries=0', spec]);
    assert.deepEqual(resolvePlaywrightInvocation(['--', '--shard=2/3']).args.slice(1), [
      'test',
      '--retries=0',
      '--shard=2/3'
    ]);
  } finally {
    if (originalRetries === undefined) {
      delete process.env.PLAYWRIGHT_RETRIES;
    } else {
      process.env.PLAYWRIGHT_RETRIES = originalRetries;
    }
  }
});

test('withoutLeadingArgSeparator removes only a leading --', () => {
  const { withoutLeadingArgSeparator } = require('./run-playwright-e2e');

  assert.deepEqual(withoutLeadingArgSeparator(['--', 'a.spec.ts']), ['a.spec.ts']);
  assert.deepEqual(withoutLeadingArgSeparator(['a.spec.ts', '--', 'b']), ['a.spec.ts', '--', 'b']);
  assert.deepEqual(withoutLeadingArgSeparator(['--']), []);
  assert.deepEqual(withoutLeadingArgSeparator([]), []);
  assert.deepEqual(withoutLeadingArgSeparator(), []);
});
