#!/usr/bin/env node
// Fails when a change adds a wall-clock bound to a test: a fixed sleep outside a polling loop, or an assertion on
// elapsed time. Both pass on an idle machine and fail on a loaded CI runner (#1184, #1286, #1297, #1503, #1506, #1577).
// scripts/test-timing-baseline.json holds the count each file had when the check started; it may only go down.
// `--update` lowers it after a fix. An occurrence is exempt only with this comment on its line or the line above:
//   // timing-exception: <reason>; expires YYYY-MM-DD; approved-by <person>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const TEST_FILE =
  /(?:^|\/)__tests__\/|^packages\/[^/]+\/test\/|^apps\/vscode-extension\/src\/(?:test|node-test)\/|\.(?:test|spec|e2e)\.[cm]?[jt]sx?$/;
const CODE = /\.[cm]?[jt]sx?$/;
const SLEEP_CALL = /^(?:sleep|delay|wait|waitForTimeout)$/;
const ELAPSED_MATCHER = /^toBe(?:Less|Greater)Than(?:OrEqual)?$/;
const ASSERTION = /^(?:assert|assert\.ok|expect)$/;
const COMPARISON = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken
]);
const EXCEPTION = /timing-exception: .+; expires (\d{4}-\d{2}-\d{2}); approved-by \S+/;

const isClockRead = node => ts.isCallExpression(node) && /^(?:Date|performance)\.now$/.test(node.expression.getText());
const contains = (node, predicate) =>
  predicate(node) || (ts.forEachChild(node, child => contains(child, predicate)) ?? false);
const isElapsed = node =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.MinusToken && contains(node, isClockRead);
const positiveLiteral = node =>
  node !== undefined && ts.isNumericLiteral(node) && Number(node.text.replace(/_/g, '')) > 0;
const isPromiseExecutor = node =>
  ts.isFunctionLike(node) && ts.isNewExpression(node.parent) && node.parent.expression.getText() === 'Promise';

function inPollingLoop(node) {
  for (
    let parent = node.parent;
    parent && (!ts.isFunctionLike(parent) || isPromiseExecutor(parent));
    parent = parent.parent
  ) {
    if (ts.isIterationStatement(parent, false)) {
      return true;
    }
  }
  return false;
}

/** Each wall-clock bound in one source file, with its 1-based line and kind. */
export function timingBoundsIn(file, text) {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const elapsedNames = new Set();
  const collectElapsedNames = node => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isElapsed(node.initializer)
    ) {
      elapsedNames.add(node.name.text);
    }
    ts.forEachChild(node, collectElapsedNames);
  };
  collectElapsedNames(source);
  const measuresElapsed = node =>
    contains(node, child => isElapsed(child) || (ts.isIdentifier(child) && elapsedNames.has(child.text)));

  const found = [];
  const add = (node, kind) =>
    found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, kind });
  const visit = node => {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText().split('.').pop();
      const [first, second] = node.arguments;
      if (name === 'setTimeout' && first && ts.isIdentifier(first) && positiveLiteral(second) && !inPollingLoop(node)) {
        add(node, 'fixed sleep');
      } else if (SLEEP_CALL.test(name) && positiveLiteral(first) && !inPollingLoop(node)) {
        add(node, 'fixed sleep');
      } else if (
        ELAPSED_MATCHER.test(name) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isCallExpression(node.expression.expression) &&
        node.expression.expression.arguments.some(measuresElapsed)
      ) {
        add(node, 'elapsed-time assertion');
      }
    }
    if (ts.isBinaryExpression(node) && COMPARISON.has(node.operatorToken.kind) && measuresElapsed(node)) {
      const call = ts.findAncestor(node, ancestor => ts.isCallExpression(ancestor) || ts.isStatement(ancestor));
      if (call && ts.isCallExpression(call) && ASSERTION.test(call.expression.getText())) {
        add(node, 'elapsed-time assertion');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const lines = text.split('\n');
  return found.map(bound => {
    const comment = [lines[bound.line - 1], lines[bound.line - 2]]
      .map(line => EXCEPTION.exec(line ?? ''))
      .find(Boolean);
    return comment ? { ...bound, expires: comment[1] } : bound;
  });
}

export function findTimingBounds(root) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(file => CODE.test(file) && TEST_FILE.test(file));
  return Object.fromEntries(
    files
      .map(file => [file, timingBoundsIn(file, readFileSync(path.join(root, file), 'utf8'))])
      .filter(([, bounds]) => bounds.length > 0)
  );
}

/** Counts each file's bounds that no unexpired exception covers, and lists the files that went over their baseline. */
export function compareWithBaseline(found, baseline, today) {
  const counts = {};
  for (const [file, bounds] of Object.entries(found)) {
    const counted = bounds.filter(bound => !bound.expires || bound.expires < today);
    if (counted.length > 0) {
      counts[file] = counted.length;
    }
  }
  const over = Object.keys(counts)
    .filter(file => counts[file] > (baseline[file] ?? 0))
    .map(file => ({ file, count: counts[file], allowed: baseline[file] ?? 0, bounds: found[file] }));
  return { counts, over };
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const baselinePath = path.join(root, 'scripts', 'test-timing-baseline.json');
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const { counts, over } = compareWithBaseline(findTimingBounds(root), baseline, today);

  if (over.length > 0) {
    console.error('A test waits on the wall clock. That passes on an idle machine and fails on a loaded CI runner.');
    for (const { file, count, allowed, bounds } of over) {
      console.error(`${file}: ${count} bound(s), baseline ${allowed}`);
      for (const { line, kind, expires } of bounds) {
        console.error(`  ${file}:${line} ${kind}${expires ? ` (exception expires ${expires})` : ''}`);
      }
    }
    console.error(
      [
        'Wait for the state the test asserts instead: poll the condition in a loop with a deadline (the `until` or',
        '`eventually` helpers in the test suites, `expect.poll` in Playwright), or drive a fake clock. An exemption needs',
        '`// timing-exception: <reason>; expires YYYY-MM-DD; approved-by <person>` on the line or the line above.'
      ].join('\n')
    );
    process.exit(1);
  }

  if (process.argv.includes('--update')) {
    const lowered = Object.fromEntries(
      Object.entries(baseline)
        .map(([file, allowed]) => [file, Math.min(allowed, counts[file] ?? 0)])
        .filter(([, allowed]) => allowed > 0)
    );
    writeFileSync(baselinePath, `${JSON.stringify(lowered, null, 2)}\n`);
    return;
  }
  const stale = Object.keys(baseline).filter(file => (counts[file] ?? 0) < baseline[file]);
  if (stale.length > 0) {
    console.log(
      `Fewer wall-clock bounds than the baseline in ${stale.join(', ')}: run node scripts/check-test-timing.mjs --update.`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
