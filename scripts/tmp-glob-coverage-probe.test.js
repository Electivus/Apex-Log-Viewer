// TEMPORARY, removed before this pull request is ready: prints which files the glob walks of the coverage tools reach
// on this runner, so the numbers can be compared between glob versions and between systems.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const store = path.join(root, 'node_modules', '.pnpm');
const pnpmDir = (prefix, name) => {
  const entry = fs
    .readdirSync(store)
    .filter(candidate => candidate.startsWith(prefix))
    .sort()[0];
  return path.join(store, entry, 'node_modules', name);
};
const from = (dir, id) => require.resolve(id, { paths: [dir] });
const relative = file => path.relative(root, path.resolve(file)).split(path.sep).join('/');
const summary = files => {
  const sorted = [...files].sort();
  return { count: sorted.length, sha256: crypto.createHash('sha256').update(sorted.join('\n')).digest('hex').slice(0, 16) };
};

test('TEMPORARY: print what the coverage globs reach on this system', () => {
  const reportersDir = pnpmDir('@jest+reporters@', path.join('@jest', 'reporters'));
  const c8Dir = pnpmDir('c8@', 'c8');
  const result = {
    platform: process.platform,
    glob: require(from(reportersDir, 'glob/package.json')).version,
    c8Glob: require(from(path.dirname(from(c8Dir, 'test-exclude/package.json')), 'glob/package.json')).version
  };

  // Jest: @jest/reporters resolves a coverageThreshold key that is not a path prefix with this call, then keeps
  // the covered files the result includes.
  const { glob } = require(from(reportersDir, 'glob'));
  const jestConfig = require(path.join(root, 'jest.config.webview.cjs'));
  const coverageFile = path.join(root, 'coverage', 'webview', 'coverage-final.json');
  const covered = fs.existsSync(coverageFile) ? Object.keys(JSON.parse(fs.readFileSync(coverageFile, 'utf8'))) : undefined;
  result.jestCovered = covered ? summary(covered.map(relative)) : null;
  result.jestThreshold = {};
  for (const group of Object.keys(jestConfig.coverageThreshold)) {
    if (group === 'global') continue;
    const matched = glob.sync(path.resolve(root, group), { windowsPathsNoEscape: true }).map(file => path.resolve(file));
    result.jestThreshold[group] = {
      globbed: summary(matched.map(relative)),
      reached: covered ? summary(covered.filter(file => matched.includes(file)).map(relative)) : null
    };
  }

  // c8: with "all": true it adds the files this walk returns and no test loaded.
  const { buildYargs } = require(from(c8Dir, './lib/parse-args'));
  const previous = process.cwd();
  process.chdir(root);
  try {
    const argv = buildYargs().parse(['--reporter', 'json', 'node', 'scripts/run-tests.js']);
    const Exclude = require(from(c8Dir, 'test-exclude'));
    const walk = new Exclude({
      exclude: argv.exclude,
      include: argv.include,
      extension: argv.extension,
      relativePath: !argv.allowExternal,
      excludeNodeModules: argv.excludeNodeModules
    }).globSync(root);
    result.c8All = summary(walk.map(file => file.split(path.sep).join('/')));
  } finally {
    process.chdir(previous);
  }

  console.log(`GLOB-PROBE ${JSON.stringify(result)}`);
  assert.ok(result.c8All.count > 0);
});
