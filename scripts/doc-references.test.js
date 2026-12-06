// Every package.json script and repository path that a document names exists, so a reader is not sent to something
// that was renamed or removed (#1635). CHANGELOG.md records the past, and a document marked `Status: retired` keeps a
// retired design, so both may name what is gone.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const paths = new Set(tracked.flatMap(file => file.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
const topFolders = new Set(tracked.filter(file => file.includes('/')).map(file => file.split('/')[0]));
const scripts = new Set(
  tracked
    .filter(file => path.basename(file) === 'package.json')
    .flatMap(file => Object.keys(JSON.parse(read(file)).scripts ?? {}))
);

/** `pnpm run <name>` where <name> is whole: `pnpm run test:*` names no script. */
const SCRIPT = /\bpnpm (?:(?:--filter|-F|-C|--dir) \S+ )*run ([\w:.-]+)(?![\w:.*-])/g;
/** A code span that holds only a path, such as `scripts/lint.mjs` or `docs/TESTING.md`. */
const PATH = /`([\w.-]+\/[^`\s]*)`/g;

function missingNames(file) {
  const folder = path.posix.dirname(file);
  return read(file)
    .split('\n')
    .flatMap((line, index) => {
      const where = `${file}:${index + 1}`;
      const missingScripts = Array.from(line.matchAll(SCRIPT), match => match[1])
        .filter(name => !scripts.has(name))
        .map(name => `${where}: pnpm run ${name}`);
      const missingPaths = Array.from(line.matchAll(PATH), match =>
        match[1].replace(/[#:].*$/, '').replace(/[/.]+$/, '')
      )
        .filter(name => topFolders.has(name.split('/')[0]) && !/[*<>{}$]/.test(name))
        .filter(name => !paths.has(name) && !paths.has(path.posix.join(folder, name)))
        .map(name => `${where}: ${name}`);
      return [...missingScripts, ...missingPaths];
    });
}

test('every script and repository path a document names exists', () => {
  const docs = tracked.filter(
    file => file.endsWith('.md') && file !== 'CHANGELOG.md' && !/^Status: retired\b/m.test(read(file))
  );

  assert.deepEqual(
    docs.flatMap(missingNames),
    [],
    'Name the script or path as it is now. A script is a key of "scripts" in a package.json; a path is a tracked file or folder.'
  );
});
