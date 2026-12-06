#!/usr/bin/env node
// Fails when a tracked test file is in no suite that CI runs. A test that CI never runs passes every pull request while
// the fix it guards breaks (#1644, and the verify skill's debugFlagsStep.test.mjs from #1359).
// Each suite asks its own runner which files it runs, so a suite here cannot claim a file its runner skips.
// scripts/test-suites-baseline.json lists the files CI did not run when this check started, each with its reason.
// It may only shrink: the check also fails on an entry that CI now runs or that is gone.
import { execFileSync } from 'node:child_process';
import { globSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { collectTests } = require('./run-node-tests.js');

export const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** `run` is the command as CI writes it. The other key names the runner and where it finds its files. */
export const SUITES = [
  { run: 'pnpm run test:webview', jest: 'jest.config.webview.cjs' },
  { run: 'pnpm run test:e2e:utils', jest: 'jest.config.e2e-utils.cjs' },
  { run: 'pnpm run test:extension:node', walk: 'apps/vscode-extension/src/node-test' },
  { run: 'node scripts/run-tests-cli.js', walk: 'apps/vscode-extension/src/test' },
  { run: 'pnpm --filter @alv/core run test', nodeTest: ['packages/core', 'test'] },
  { run: 'pnpm --filter @alv/protocol run test', nodeTest: ['packages/protocol', 'test'] },
  { run: 'pnpm --filter @electivus/plugin-electivus run test', nodeTest: ['packages/sf-plugin', 'test'] },
  { run: 'pnpm run test:scripts', nodeTest: ['.', 'test:scripts'] },
  { run: 'node scripts/run-playwright-e2e.js', playwright: 'playwright.config.ts' },
  { run: 'node scripts/run-playwright-cli-e2e.js', playwright: 'playwright.cli.config.ts' }
];

const toPosix = file => file.split(path.sep).join('/');
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const runNode = (root, args) =>
  execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });

/** The text of every workflow, with each `pnpm run <script>` of the root package.json followed by that script. */
export function ciCommands(root) {
  const { scripts } = readJson(path.join(root, 'package.json'));
  const seen = new Set();
  const expand = text =>
    [text]
      .concat(
        Array.from(text.matchAll(/\bpnpm (?:run )?([\w:.-]+)/g), ([, name]) => {
          if (!scripts[name] || seen.has(name)) {
            return '';
          }
          seen.add(name);
          return expand(scripts[name]);
        })
      )
      .join('\n');
  const workflows = path.join(root, '.github', 'workflows');
  return readdirSync(workflows)
    .filter(file => /\.ya?ml$/.test(file))
    .map(file => expand(readFileSync(path.join(workflows, file), 'utf8')))
    .join('\n');
}

/** The files `node --test` finds for each pattern in one package.json script, relative to the repository. */
function nodeTestFiles(root, dir, script) {
  const command = readJson(path.join(root, dir, 'package.json')).scripts[script];
  const patterns = command
    .split('&&')
    .filter(part => /\bnode\b.*\s--test\s/.test(part))
    .flatMap(part => part.split(/\s--test\s/)[1].match(/\S+/g) ?? [])
    .filter(arg => !arg.startsWith('-'))
    .map(arg => arg.replace(/^"(.*)"$/, '$1'));
  return patterns.flatMap(pattern =>
    globSync(pattern, { cwd: path.join(root, dir) }).map(file => path.join(dir, file))
  );
}

/** The files one suite's runner runs, relative to the repository, in POSIX form. */
export function suiteFiles(root, suite) {
  let files;
  if (suite.jest) {
    files = JSON.parse(
      runNode(root, [require.resolve('jest/bin/jest'), '--config', suite.jest, '--listTests', '--json'])
    );
  } else if (suite.walk) {
    files = collectTests(path.join(root, suite.walk));
  } else if (suite.nodeTest) {
    files = nodeTestFiles(root, ...suite.nodeTest);
  } else {
    const cli = require.resolve('@playwright/test/cli');
    const report = JSON.parse(runNode(root, [cli, 'test', '--list', '-c', suite.playwright, '--reporter=json']));
    files = report.suites.map(spec => path.join(report.config.rootDir, spec.file));
  }
  return files.map(file => toPosix(path.relative(root, path.resolve(root, file))));
}

export function trackedTestFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(file => TEST_FILE.test(file));
}

/** Tracked test files that no suite CI runs, and baseline entries that no longer name such a file. */
export function findUnrunTests(root, baseline, suites = SUITES) {
  const ci = ciCommands(root);
  // `pnpm run test:webview` is not run by `pnpm run test:webview:watch`.
  const inCi = suite => ci.split(suite.run).some((after, index) => index > 0 && !/^[\w:.-]/.test(after));
  const run = new Set(suites.filter(inCi).flatMap(suite => suiteFiles(root, suite)));
  const unrun = trackedTestFiles(root).filter(file => !run.has(file));
  return {
    added: unrun.filter(file => !(file in baseline)),
    stale: Object.keys(baseline).filter(file => !unrun.includes(file))
  };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const baselinePath = 'scripts/test-suites-baseline.json';
  const { added, stale } = findUnrunTests(root, readJson(path.join(root, baselinePath)));
  if (added.length > 0) {
    console.error(
      [
        'CI runs no suite that finds these test files, so a pull request that breaks what they check still passes:',
        ...added.map(file => `  ${file}`),
        'Name each file the way a suite in SUITES of scripts/check-test-suites.mjs finds its tests, or add a suite',
        'there whose `run` command a workflow in .github/workflows runs.'
      ].join('\n')
    );
  }
  if (stale.length > 0) {
    console.error(
      [
        `CI now runs these files, or they are gone. Remove them from ${baselinePath}:`,
        ...stale.map(f => `  ${f}`)
      ].join('\n')
    );
  }
  process.exitCode = added.length > 0 || stale.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
