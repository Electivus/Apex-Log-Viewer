const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const loadCheckTypes = () => import('./check-types.mjs');

function gitRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-check-types-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return root;
}

test('a tracked TypeScript file that no project includes is reported', async t => {
  const { findUncheckedFiles } = await loadCheckTypes();
  const root = gitRepo(t, {
    'tsconfig.app.json': JSON.stringify({ include: ['src/**/*.ts'] }),
    'src/index.ts': 'export const answer = 42;\n',
    'test/e2e/specs/newPanel.e2e.spec.ts': 'export {};\n',
    'test/e2e/utils/helper.tsx': 'export {};\n',
    'types/env.d.ts': 'declare const injected: string;\n'
  });

  assert.deepEqual(findUncheckedFiles(root, ['tsconfig.app.json']), [
    'test/e2e/specs/newPanel.e2e.spec.ts',
    'test/e2e/utils/helper.tsx'
  ]);
});

test('files any listed project includes pass, and untracked files are ignored', async t => {
  const { findUncheckedFiles } = await loadCheckTypes();
  const root = gitRepo(t, {
    'tsconfig.app.json': JSON.stringify({ include: ['src/**/*.ts'] }),
    'packages/lib/tsconfig.test.json': JSON.stringify({ include: ['test/**/*.ts'] }),
    'src/index.ts': 'export const answer = 42;\n',
    'packages/lib/test/lib.test.ts': 'export {};\n'
  });
  fs.writeFileSync(path.join(root, 'scratch.ts'), 'export {};\n');

  assert.deepEqual(findUncheckedFiles(root, ['tsconfig.app.json', 'packages/lib/tsconfig.test.json']), []);
});
