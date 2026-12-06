const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const loadCheck = () => import('./check-test-suites.mjs');
const suites = [{ run: 'pnpm run test:units', nodeTest: ['.', 'test:units'] }];

function gitRepo(t, { scripts, workflow, files }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-check-test-suites-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const all = {
    'package.json': JSON.stringify({ scripts }),
    '.github/workflows/ci.yml': `jobs:\n  test:\n    steps:\n      - run: ${workflow}\n`,
    ...Object.fromEntries(files.map(file => [file, "require('node:test');\n"]))
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return root;
}

test('a test file that no suite finds is reported, one that a suite CI runs finds is not', async t => {
  const { findUnrunTests } = await loadCheck();
  const root = gitRepo(t, {
    scripts: { 'test:ci': 'pnpm run test:units --ci', 'test:units': 'node --test "units/*.test.js"' },
    workflow: 'pnpm run test:ci',
    files: ['units/parse.test.js', 'browser/tail.browser.test.mjs', 'units/helper.js']
  });

  assert.deepEqual(findUnrunTests(root, {}, suites), { added: ['browser/tail.browser.test.mjs'], stale: [] });
});

test('the files of a suite whose command no workflow runs count as not run', async t => {
  const { findUnrunTests } = await loadCheck();
  const root = gitRepo(t, {
    scripts: { 'test:units': 'node --test "units/*.test.js"', 'test:units:watch': 'node watch.js' },
    workflow: 'pnpm run test:units:watch',
    files: ['units/parse.test.js']
  });

  assert.deepEqual(findUnrunTests(root, {}, suites).added, ['units/parse.test.js']);
});

test('a baseline entry keeps its file from failing, and an entry for a file that CI now runs is stale', async t => {
  const { findUnrunTests } = await loadCheck();
  const root = gitRepo(t, {
    scripts: { 'test:units': 'node --test "units/*.test.js"' },
    workflow: 'pnpm run test:units',
    files: ['units/parse.test.js', 'lab/load.lab.spec.ts']
  });
  const baseline = { 'lab/load.lab.spec.ts': 'run on demand', 'units/parse.test.js': 'not run yet' };

  assert.deepEqual(findUnrunTests(root, baseline, suites), { added: [], stale: ['units/parse.test.js'] });
});

function commitBaseline(t, baseline) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-check-test-suites-base-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
      encoding: 'utf8'
    }).trim();
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'README.md'), 'base\n');
  if (baseline) {
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.writeFileSync(path.join(root, 'scripts', 'baseline.json'), JSON.stringify(baseline));
  }
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  return root;
}

test('an entry the base commit lacks is new, while dropping one is not', async t => {
  const { baseCommit, newExceptions } = await loadCheck();
  const root = commitBaseline(t, { 'lab/load.lab.spec.ts': 'run on demand', 'browser/tail.test.mjs': 'needs Chrome' });
  const base = baseCommit(root, { ALV_BASELINE_BASE: 'HEAD' });
  const grown = { 'lab/load.lab.spec.ts': 'run on demand', 'skill/debugFlagsStep.test.mjs': 'not run yet' };

  assert.deepEqual(newExceptions(root, 'scripts/baseline.json', grown, base), ['skill/debugFlagsStep.test.mjs']);
  assert.deepEqual(newExceptions(root, 'scripts/baseline.json', { 'lab/load.lab.spec.ts': 'run' }, base), []);
});

test('a base commit with no baseline allows every entry, since the baseline starts there', async t => {
  const { baseCommit, newExceptions } = await loadCheck();
  const root = commitBaseline(t, undefined);

  assert.deepEqual(
    newExceptions(
      root,
      'scripts/baseline.json',
      { 'lab/load.lab.spec.ts': 'run on demand' },
      baseCommit(root, { ALV_BASELINE_BASE: 'HEAD' })
    ),
    []
  );
});

test('without a base commit the check fails and says how to give it one', async t => {
  const { baseCommit } = await loadCheck();
  const root = commitBaseline(t, {});

  assert.throws(() => baseCommit(root, {}), /origin\/main.*ALV_BASELINE_BASE/s);
  assert.throws(() => baseCommit(root, { ALV_BASELINE_BASE: 'HEAD^1' }), /ALV_BASELINE_BASE/);
});
