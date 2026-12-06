const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const modulePath = path.join(__dirname, 'publish-npm-package-if-needed.mjs');

function writePackageManifest(rootDir, { name = '@electivus/apex-log-viewer-linux-x64', version = '0.1.1' } = {}) {
  fs.mkdirSync(rootDir, { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name, version }, null, 2));
}

const TARBALL_URL =
  'https://registry.npmjs.org/@electivus/apex-log-viewer-linux-x64/-/apex-log-viewer-linux-x64-0.1.1.tgz';
const NOT_FOUND = {
  status: 1,
  stdout: '',
  stderr: 'npm error code E404\nnpm error 404 No match found for version 0.1.1\n'
};

// The registry as the 0.6.0 release saw it (#1650): the version is missing, then listed with a tarball that
// returns 404, then served. Each phase lasts a number of polls; the clock moves only when the script sleeps.
function fakeRegistry({ unlistedPolls, unservedPolls, versionExists = false }) {
  const registry = { clockMs: 0, published: versionExists, listedAt: undefined, tarballRequests: [] };

  registry.runCommand = args => {
    if (args[0] === 'publish') {
      registry.published = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'view' && args[2] === 'version') {
      return registry.published ? { status: 0, stdout: '"0.1.1"\n', stderr: '' } : NOT_FOUND;
    }
    if (args[0] === 'view' && args[2] === 'dist.tarball') {
      if (unlistedPolls > 0) {
        unlistedPolls -= 1;
        return NOT_FOUND;
      }
      return { status: 0, stdout: `${JSON.stringify(TARBALL_URL)}\n`, stderr: '' };
    }
    throw new Error(`unexpected npm command: ${args.join(' ')}`);
  };
  registry.fetchStatus = async url => {
    registry.tarballRequests.push(url);
    if (unservedPolls > 0) {
      unservedPolls -= 1;
      return 404;
    }
    return 200;
  };
  registry.now = () => registry.clockMs;
  registry.sleep = async ms => {
    registry.clockMs += ms;
  };
  return registry;
}

async function withPackageDir(prefix, body) {
  const packageDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    writePackageManifest(packageDir);
    return await body(packageDir);
  } finally {
    fs.rmSync(packageDir, { recursive: true, force: true });
  }
}

test('publishPackageIfNeeded returns only once the registry serves the published tarball', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const registry = fakeRegistry({ unlistedPolls: 3, unservedPolls: 20 });

  const result = await withPackageDir('alv-npm-publish-wait-', packageDir =>
    mod.publishPackageIfNeeded(packageDir, { logger: { log() {} }, ...registry })
  );

  assert.equal(result.published, true);
  assert.equal(result.tarballUrl, TARBALL_URL);
  assert.equal(registry.tarballRequests.length, 21, 'expected polling until the tarball returned 200');
});

test('publishPackageIfNeeded waits for the tarball when an earlier run already published the version', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const registry = fakeRegistry({ unlistedPolls: 0, unservedPolls: 4, versionExists: true });

  const result = await withPackageDir('alv-npm-publish-rerun-', packageDir =>
    mod.publishPackageIfNeeded(packageDir, { logger: { log() {} }, ...registry })
  );

  assert.equal(result.published, false);
  assert.equal(registry.tarballRequests.length, 5);
});

test('publishPackageIfNeeded fails when the version is listed but its tarball is not served in time', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const registry = fakeRegistry({ unlistedPolls: 0, unservedPolls: Infinity });

  await withPackageDir('alv-npm-publish-unserved-', packageDir =>
    assert.rejects(mod.publishPackageIfNeeded(packageDir, { logger: { log() {} }, ...registry }), error => {
      assert.match(error.message, /@electivus\/apex-log-viewer-linux-x64@0\.1\.1 is listed on the registry/);
      assert.match(error.message, /its tarball .*apex-log-viewer-linux-x64-0\.1\.1\.tgz is not served yet/);
      return true;
    })
  );
  assert.ok(registry.clockMs >= mod.TARBALL_WAIT_TIMEOUT_MS, 'expected the wait to last its whole limit');
});

test('publishPackageIfNeeded fails when the published version never appears on the registry', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const registry = fakeRegistry({ unlistedPolls: Infinity, unservedPolls: 0 });

  await withPackageDir('alv-npm-publish-unlisted-', packageDir =>
    assert.rejects(
      mod.publishPackageIfNeeded(packageDir, { logger: { log() {} }, ...registry }),
      /@electivus\/apex-log-viewer-linux-x64@0\.1\.1 is not listed on the registry/
    )
  );
  assert.deepEqual(registry.tarballRequests, []);
});

test('publishPackageIfNeeded skips npm publish when the package version already exists', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const packageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-npm-publish-skip-'));
  const calls = [];

  try {
    writePackageManifest(packageDir);

    const result = await mod.publishPackageIfNeeded(packageDir, {
      tag: 'latest',
      access: 'public',
      logger: { log() {} },
      fetchStatus: async () => 200,
      runCommand(args) {
        calls.push(args);

        if (args[0] === 'view' && args[2] === 'version') {
          return { status: 0, stdout: '"0.1.1"\n', stderr: '' };
        }

        if (args[0] === 'view' && args[2] === 'dist.tarball') {
          return { status: 0, stdout: `${JSON.stringify(TARBALL_URL)}\n`, stderr: '' };
        }

        throw new Error('publish should be skipped when the version already exists');
      }
    });

    assert.deepEqual(calls, [
      ['view', '@electivus/apex-log-viewer-linux-x64@0.1.1', 'version', '--json'],
      ['view', '@electivus/apex-log-viewer-linux-x64@0.1.1', 'dist.tarball', '--json', '--prefer-online']
    ]);
    assert.equal(result.published, false);
    assert.equal(result.name, '@electivus/apex-log-viewer-linux-x64');
    assert.equal(result.version, '0.1.1');
  } finally {
    fs.rmSync(packageDir, { recursive: true, force: true });
  }
});

test('publishPackageIfNeeded publishes when npm view reports the version is missing', async () => {
  const mod = await import(pathToFileURL(modulePath).href);
  const packageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-npm-publish-new-'));
  const calls = [];

  try {
    writePackageManifest(packageDir);

    const result = await mod.publishPackageIfNeeded(packageDir, {
      tag: 'next',
      access: 'public',
      logger: { log() {} },
      fetchStatus: async () => 200,
      runCommand(args) {
        calls.push(args);

        if (args[0] === 'view' && args[2] === 'dist.tarball') {
          return { status: 0, stdout: `${JSON.stringify(TARBALL_URL)}\n`, stderr: '' };
        }

        if (args[0] === 'view') {
          return {
            status: 1,
            stdout: '',
            stderr: 'npm ERR! code E404\nnpm ERR! 404 No match found for version 0.1.1\n'
          };
        }

        if (args[0] === 'publish') {
          return { status: 0, stdout: '', stderr: '' };
        }

        throw new Error(`unexpected npm command: ${args.join(' ')}`);
      }
    });

    assert.deepEqual(calls, [
      ['view', '@electivus/apex-log-viewer-linux-x64@0.1.1', 'version', '--json'],
      ['publish', path.resolve(packageDir), '--tag', 'next', '--access', 'public'],
      ['view', '@electivus/apex-log-viewer-linux-x64@0.1.1', 'dist.tarball', '--json', '--prefer-online']
    ]);
    assert.equal(result.published, true);
    assert.equal(result.name, '@electivus/apex-log-viewer-linux-x64');
    assert.equal(result.version, '0.1.1');
  } finally {
    fs.rmSync(packageDir, { recursive: true, force: true });
  }
});

test('isDirectExecution resolves relative CLI paths consistently with other repo scripts', async () => {
  const mod = await import(pathToFileURL(modulePath).href);

  assert.equal(
    mod.isDirectExecution('scripts/publish-npm-package-if-needed.mjs', pathToFileURL(modulePath).href),
    true
  );
  assert.equal(mod.isDirectExecution('scripts/not-this-script.mjs', pathToFileURL(modulePath).href), false);
});
