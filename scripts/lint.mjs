#!/usr/bin/env node
// `pnpm run lint`: ESLint over every tracked JavaScript and TypeScript file, so a new folder cannot skip lint.
// Pass --fix to write fixes.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const CODE = /\.(?:[cm]?[jt]s|tsx)$/;

export function trackedCodeFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(file => CODE.test(file));
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const fix = process.argv.includes('--fix');
  const eslint = new ESLint({ cwd: root, fix, warnIgnored: false });
  const results = await eslint.lintFiles(trackedCodeFiles(root));
  if (fix) {
    await ESLint.outputFixes(results);
  }
  const formatter = await eslint.loadFormatter('stylish');
  const output = await formatter.format(results);
  if (output) {
    console.log(output);
  }
  process.exitCode = results.some(result => result.errorCount > 0) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
