const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

const modulePath = path.join(__dirname, 'stage-sf-plugin-npm-package.mjs');

async function loadModule() {
  return import(`${pathToFileURL(modulePath).href}?t=${Date.now()}`);
}

async function writeFile(filePath, contents) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, contents, 'utf8');
}

test('Salesforce CLI npm packaging includes the canonical Agent Skill catalog', async () => {
  const manifest = JSON.parse(
    await fs.readFile(path.join(__dirname, '..', 'packages', 'sf-plugin', 'package.json'), 'utf8')
  );

  assert.equal(manifest.files.includes('/skills'), true);
  assert.match(manifest.scripts.build, /copy-sf-plugin-skills/);
});

test('stageSfPluginPackage writes a publishable manifest and copies declared files', async () => {
  const mod = await loadModule();
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-plugin-stage-'));
  const packageDir = path.join(repoRoot, 'packages', 'sf-plugin');
  const outDir = path.join(repoRoot, 'dist', 'sf-plugin-npm');

  await writeFile(
    path.join(packageDir, 'package.json'),
    JSON.stringify(
      {
        name: '@electivus/plugin-electivus',
        version: '1.2.3',
        private: true,
        files: ['/bin', '/lib', '/messages', '/README.md', '/oclif.manifest.json']
      },
      null,
      2
    )
  );
  await writeFile(path.join(packageDir, 'bin', 'run.js'), 'runner');
  await writeFile(path.join(packageDir, 'lib', 'index.js'), 'module');
  await writeFile(path.join(packageDir, 'messages', 'electivus.json'), '{}');
  await writeFile(path.join(packageDir, 'README.md'), '# Plugin documentation\n');
  await writeFile(path.join(packageDir, 'oclif.manifest.json'), '{}');

  const result = await mod.stageSfPluginPackage({ repoRoot, outDir });

  const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@electivus/plugin-electivus');
  assert.equal('private' in manifest, false);
  assert.deepEqual(result.files, ['bin', 'lib', 'messages', 'README.md', 'oclif.manifest.json']);
  assert.equal(await fs.readFile(path.join(outDir, 'bin', 'run.js'), 'utf8'), 'runner');
  assert.equal(await fs.readFile(path.join(outDir, 'README.md'), 'utf8'), '# Plugin documentation\n');
  await assert.rejects(fs.access(path.join(outDir, 'skills')));
});

test('stageSfPluginPackage fails when build artifacts are missing', async () => {
  const mod = await loadModule();
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-plugin-stage-missing-'));
  const packageDir = path.join(repoRoot, 'packages', 'sf-plugin');

  await writeFile(
    path.join(packageDir, 'package.json'),
    JSON.stringify({
      name: '@electivus/plugin-electivus',
      version: '1.2.3',
      private: true,
      files: ['/lib']
    })
  );

  await assert.rejects(
    mod.stageSfPluginPackage({ repoRoot }),
    /missing plugin package artifact .*packages[\\/]sf-plugin[\\/]lib/
  );
});

test('stageSfPluginPackage materializes the private workspace core for npm bundling', async () => {
  const mod = await loadModule();
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-plugin-stage-core-'));
  const packageDir = path.join(repoRoot, 'packages', 'sf-plugin');
  const outDir = path.join(repoRoot, 'dist', 'sf-plugin-npm');

  await writeFile(
    path.join(packageDir, 'package.json'),
    JSON.stringify({
      name: '@electivus/plugin-electivus',
      version: '1.2.3',
      private: true,
      files: ['/lib'],
      dependencies: { '@alv/core': 'workspace:*' },
      bundleDependencies: ['@alv/core']
    })
  );
  await writeFile(path.join(packageDir, 'lib', 'index.js'), 'plugin');
  await writeFile(
    path.join(repoRoot, 'packages', 'core', 'package.json'),
    JSON.stringify({
      name: '@alv/core',
      version: '0.0.0',
      private: true,
      main: 'lib/index.js',
      exports: { '.': './lib/index.js', './executionMap': './lib/executionMap/index.js' }
    })
  );
  await writeFile(path.join(repoRoot, 'packages', 'core', 'lib', 'index.js'), 'core');
  await writeFile(path.join(repoRoot, 'packages', 'core', 'lib', 'executionMap', 'index.js'), 'map');

  await mod.stageSfPluginPackage({ repoRoot, outDir });

  const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'package.json'), 'utf8'));
  const coreManifest = JSON.parse(
    await fs.readFile(path.join(outDir, 'node_modules', '@alv', 'core', 'package.json'), 'utf8')
  );
  assert.equal(manifest.dependencies['@alv/core'], '0.0.0');
  assert.equal(coreManifest.private, undefined);
  assert.deepEqual(coreManifest.exports, { '.': './lib/index.js' }, 'the plugin never loads the execution map');
  await assert.rejects(fs.access(path.join(outDir, 'node_modules', '@alv', 'core', 'lib', 'executionMap')), {
    code: 'ENOENT'
  });
  assert.equal(await fs.readFile(path.join(outDir, 'node_modules', '@alv', 'core', 'lib', 'index.js'), 'utf8'), 'core');
});

test('stageSfPluginPackage declares the runtime dependencies of the bundled core, which npm would not install', async () => {
  const mod = await loadModule();
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-plugin-stage-core-deps-'));
  const packageDir = path.join(repoRoot, 'packages', 'sf-plugin');
  const outDir = path.join(repoRoot, 'dist', 'sf-plugin-npm');
  const writePlugin = dependencies =>
    writeFile(
      path.join(packageDir, 'package.json'),
      JSON.stringify({
        name: '@electivus/plugin-electivus',
        version: '1.2.3',
        files: ['/lib'],
        dependencies: { '@alv/core': 'workspace:*', ...dependencies },
        bundleDependencies: ['@alv/core']
      })
    );
  await writePlugin({ '@salesforce/core': '^9.2.0' });
  await writeFile(path.join(packageDir, 'lib', 'index.js'), 'plugin');
  await writeFile(
    path.join(repoRoot, 'packages', 'core', 'package.json'),
    JSON.stringify({
      name: '@alv/core',
      version: '0.0.0',
      dependencies: { '@salesforce/core': '^9.2.0', undici: '^8.12.3' }
    })
  );
  await writeFile(path.join(repoRoot, 'packages', 'core', 'lib', 'index.js'), 'core');

  await mod.stageSfPluginPackage({ repoRoot, outDir });

  const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'package.json'), 'utf8'));
  assert.deepEqual(manifest.dependencies, { '@alv/core': '0.0.0', '@salesforce/core': '^9.2.0', undici: '^8.12.3' });

  await writePlugin({ '@salesforce/core': '^9.4.5' });
  await assert.rejects(
    mod.stageSfPluginPackage({ repoRoot, outDir }),
    /the plugin declares @salesforce\/core@\^9\.4\.5 but the bundled core needs @salesforce\/core@\^9\.2\.0/
  );
});

test("core's @jsforce/jsforce-node floor is not below the one @salesforce/core declares", () => {
  const root = path.join(__dirname, '..');
  const salesforceCore = require(path.join(root, 'packages/sf-plugin/node_modules/@salesforce/core/package.json'));
  const coreManifest = require(path.join(root, 'packages/core/package.json'));
  const [ours, theirs] = [
    coreManifest.dependencies['@jsforce/jsforce-node'],
    salesforceCore.dependencies['@jsforce/jsforce-node']
  ].map(range => range.replace(/^\^/, ''));

  assert.ok(
    ours.localeCompare(theirs, 'en', { numeric: true }) >= 0,
    `core declares @jsforce/jsforce-node ^${ours}, below ^${theirs} from @salesforce/core ${salesforceCore.version}`
  );
});
