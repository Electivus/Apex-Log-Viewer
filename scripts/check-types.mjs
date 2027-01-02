#!/usr/bin/env node
// The one list of TypeScript projects that `pnpm run check-types` and `pnpm run compile` check.
// A tracked .ts or .tsx file that no project includes fails the check, so a new folder cannot skip type checking.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const PROJECTS = [
  'tsconfig.extension.json',
  'tsconfig.test.json',
  'tsconfig.webview-tests.json',
  'tsconfig.e2e.json',
  'packages/core/tsconfig.test.json',
  'packages/protocol/tsconfig.test.json',
  'packages/sf-plugin/tsconfig.json',
  'packages/sf-plugin/tsconfig.test.json',
  '.agents/skills/statechart/scripts/tsconfig.json'
];

const TYPESCRIPT_SOURCE = /\.(?:[cm]?ts|tsx)$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const toPosix = file => file.split(path.sep).join('/');

export function projectFiles(root, project) {
  const configPath = path.join(root, project);
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(`${project}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
      }
    }
  );
  if (!parsed) {
    throw new Error(`${project}: cannot read the project`);
  }
  return parsed.fileNames.map(file => toPosix(path.relative(root, file)));
}

export function trackedTypeScriptFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(file => TYPESCRIPT_SOURCE.test(file) && !DECLARATION.test(file));
}

export function findUncheckedFiles(root, projects = PROJECTS) {
  const checked = new Set(projects.flatMap(project => projectFiles(root, project)));
  return trackedTypeScriptFiles(root).filter(file => !checked.has(file));
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const unchecked = findUncheckedFiles(root);
  if (unchecked.length > 0) {
    console.error(
      [
        `${unchecked.length} tracked TypeScript file(s) are in no type-checked project:`,
        ...unchecked.map(file => `  ${file}`),
        'Add each file to the "include" of one of these projects, or add a project to PROJECTS in scripts/check-types.mjs:',
        ...PROJECTS.map(project => `  ${project}`)
      ].join('\n')
    );
    process.exit(1);
  }

  const tsc = path.join(root, 'node_modules', 'typescript7', 'bin', 'tsc');
  const failed = PROJECTS.filter(project => {
    console.log(`tsc --noEmit -p ${project}`);
    const { status } = spawnSync(process.execPath, [tsc, '--noEmit', '-p', project], { cwd: root, stdio: 'inherit' });
    return status !== 0;
  });
  if (failed.length > 0) {
    console.error(`Type errors in: ${failed.join(', ')}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
