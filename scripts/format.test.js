const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const loadFormat = () => import('./format.mjs');

const unformatted = 'export const answer = {a:1}\n';
const formatted = 'export const answer = { a: 1 };\n';

function gitRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-format-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, { '.prettierrc': '{ "singleQuote": true }\n', ...files });
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return root;
}

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

test('a file Git tracks or would add is reported when it differs from Prettier, and left as it is', async t => {
  const { formatFiles } = await loadFormat();
  const root = gitRepo(t, {
    'src/tracked.ts': unformatted,
    'src/clean.ts': formatted,
    'docs/notes.md': '# Notes\n\n* one\n'
  });
  write(root, { 'src/new.ts': unformatted });

  assert.deepEqual((await formatFiles(root)).sort(), ['docs/notes.md', 'src/new.ts', 'src/tracked.ts']);
  assert.equal(read(root, 'src/tracked.ts'), unformatted);
});

test('write rewrites the files that differ, and a second pass finds none', async t => {
  const { formatFiles } = await loadFormat();
  const root = gitRepo(t, { 'src/tracked.ts': unformatted, 'src/clean.ts': formatted });

  assert.deepEqual(await formatFiles(root, { write: true }), ['src/tracked.ts']);
  assert.equal(read(root, 'src/tracked.ts'), formatted);
  assert.deepEqual(await formatFiles(root), []);
});

test('files outside the repository contents are never read or rewritten', async t => {
  const { formatFiles } = await loadFormat();
  const root = gitRepo(t, {
    '.gitignore': 'dist/\n',
    '.prettierignore': 'generated/\n',
    'generated/bundle.ts': unformatted,
    'removed.ts': unformatted,
    'notes.unknown': unformatted
  });
  write(root, { 'dist/out.js': unformatted, 'worktrees/other/src/index.ts': unformatted });
  execFileSync('git', ['init', '-q'], { cwd: path.join(root, 'worktrees/other') });
  fs.rmSync(path.join(root, 'removed.ts'));

  assert.deepEqual(await formatFiles(root, { write: true }), []);
  for (const file of ['generated/bundle.ts', 'dist/out.js', 'worktrees/other/src/index.ts', 'notes.unknown']) {
    assert.equal(read(root, file), unformatted, file);
  }
});

test('a file Prettier cannot parse fails with its path', async t => {
  const { formatFiles } = await loadFormat();
  const root = gitRepo(t, { 'src/broken.ts': 'export const = ;\n' });

  await assert.rejects(formatFiles(root), /^Error: src\/broken\.ts: /);
});
