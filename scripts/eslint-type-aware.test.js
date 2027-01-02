const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const fixturePath = path.join(
  repoRoot,
  'apps',
  'vscode-extension',
  'src',
  'test',
  'fixtures',
  'eslintTypeAware.fixture.ts'
);

test('repo ESLint config reports floating promises in TypeScript files', async () => {
  const { ESLint } = require('eslint');
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: path.join(repoRoot, 'eslint.config.mjs'),
    ignore: false
  });

  const [result] = await eslint.lintFiles([fixturePath]);
  const floatingPromiseMessage = result.messages.find(
    message => message.ruleId === '@typescript-eslint/no-floating-promises'
  );

  assert.ok(
    floatingPromiseMessage,
    `Expected @typescript-eslint/no-floating-promises, got ${JSON.stringify(result.messages, null, 2)}`
  );
});

test('lint configures every tracked JavaScript and TypeScript file', async () => {
  const { ESLint } = require('eslint');
  const { trackedCodeFiles } = await import('./lint.mjs');
  const eslint = new ESLint({ cwd: repoRoot });
  const unlinted = [];
  const ignoredFolders = ['plugins/', '.agents/skills/statechart/'];
  for (const file of trackedCodeFiles(repoRoot)) {
    if (
      !ignoredFolders.some(folder => file.startsWith(folder)) &&
      file !== path.relative(repoRoot, fixturePath).split(path.sep).join('/')
    ) {
      if ((await eslint.calculateConfigForFile(file)) === undefined) {
        unlinted.push(file);
      }
    }
  }

  assert.deepEqual(unlinted, []);
});

test('lint reports a name a script calls without importing it', async () => {
  const { ESLint } = require('eslint');
  const eslint = new ESLint({ cwd: repoRoot });
  const [result] = await eslint.lintText(
    "const { rmSync } = require('fs');\nif (!existsSync('app.vsix')) rmSync('out', { recursive: true });\n",
    { filePath: path.join(repoRoot, 'scripts', 'lint-probe.js') }
  );

  assert.deepEqual(
    result.messages.map(({ ruleId, line }) => ({ ruleId, line })),
    [{ ruleId: 'no-undef', line: 2 }]
  );
});

test('lint applies each typescript-eslint rule to every tracked TypeScript file', async () => {
  const { ESLint } = require('eslint');
  const { trackedCodeFiles } = await import('./lint.mjs');
  const eslint = new ESLint({ cwd: repoRoot });
  const severities = new Map();
  for (const file of trackedCodeFiles(repoRoot)) {
    if (/\.(?:[cm]?ts|tsx)$/.test(file)) {
      // undefined: ESLint ignores the file.
      const config = await eslint.calculateConfigForFile(file);
      if (config) {
        const rules = Object.entries(config.rules ?? {}).filter(([rule]) => rule.startsWith('@typescript-eslint/'));
        severities.set(file, new Map(rules.map(([rule, [severity]]) => [rule, severity])));
      }
    }
  }
  const strongest = new Map();
  for (const rules of severities.values()) {
    for (const [rule, severity] of rules) {
      strongest.set(rule, Math.max(severity, strongest.get(rule) ?? 0));
    }
  }
  const weaker = [];
  for (const [file, rules] of severities) {
    for (const [rule, severity] of strongest) {
      if ((rules.get(rule) ?? 0) < severity) {
        weaker.push(`${file}: ${rule}`);
      }
    }
  }

  assert.deepEqual(
    weaker,
    [],
    "A typescript-eslint rule is weaker in these files than elsewhere. Set it in eslint.config.mjs's block for '**/*.{ts,tsx,mts,cts}', not in a block for some folders."
  );
});
