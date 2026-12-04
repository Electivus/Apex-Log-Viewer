const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const fixturePath = path.join(repoRoot, "apps", "vscode-extension", "src", "test", "fixtures", "eslintTypeAware.fixture.ts");

test("repo ESLint config reports floating promises in TypeScript files", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: path.join(repoRoot, "eslint.config.mjs"),
    ignore: false,
  });

  const [result] = await eslint.lintFiles([fixturePath]);
  const floatingPromiseMessage = result.messages.find(
    (message) => message.ruleId === "@typescript-eslint/no-floating-promises",
  );

  assert.ok(
    floatingPromiseMessage,
    `Expected @typescript-eslint/no-floating-promises, got ${JSON.stringify(result.messages, null, 2)}`,
  );
});

test("lint configures every tracked JavaScript and TypeScript file", async () => {
  const { ESLint } = require("eslint");
  const { trackedCodeFiles } = await import("./lint.mjs");
  const eslint = new ESLint({ cwd: repoRoot });
  const unlinted = [];
  for (const file of trackedCodeFiles(repoRoot)) {
    if (!file.startsWith("plugins/") && file !== path.relative(repoRoot, fixturePath).split(path.sep).join("/")) {
      if ((await eslint.calculateConfigForFile(file)) === undefined) {
        unlinted.push(file);
      }
    }
  }

  assert.deepEqual(unlinted, []);
});

test("lint reports a name a script calls without importing it", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint({ cwd: repoRoot });
  const [result] = await eslint.lintText(
    "const { rmSync } = require('fs');\nif (!existsSync('app.vsix')) rmSync('out', { recursive: true });\n",
    { filePath: path.join(repoRoot, "scripts", "lint-probe.js") },
  );

  assert.deepEqual(
    result.messages.map(({ ruleId, line }) => ({ ruleId, line })),
    [{ ruleId: "no-undef", line: 2 }],
  );
});

test("lint reports an object written as text in TypeScript outside the src folders", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint({ cwd: repoRoot });
  for (const file of [
    "test/e2e/utils/tooling.ts",
    "test/e2e/utils/__tests__/tooling.test.ts",
    "packages/core/test/core.test.ts",
    ".agents/skills/verify-apex-log-viewer/scripts/session.ts",
    "playwright.config.ts",
  ]) {
    const [result] = await eslint.lintText("export const text = String({ id: 1 });\n", {
      filePath: path.join(repoRoot, file),
    });

    assert.deepEqual(
      result.messages.map(({ ruleId }) => ruleId),
      ["@typescript-eslint/no-base-to-string"],
      file,
    );
  }
});
