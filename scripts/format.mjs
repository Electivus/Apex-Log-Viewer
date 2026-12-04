#!/usr/bin/env node
// `pnpm run format` and `pnpm run format:check`: Prettier over the files Git tracks or would add, so a build output,
// a nested worktree or a scratch folder Git ignores is never read or rewritten.
// Pass --check to list the files that differ from Prettier's output and fail, without writing.
import { execFileSync } from 'node:child_process';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

function candidateFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8'
  });
  return [...new Set(listed.split('\0').filter(Boolean))];
}

async function isRegularFile(filePath) {
  try {
    return (await lstat(filePath)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

// The files whose text differs from Prettier's output, as paths from root. With `write`, each one is rewritten.
export async function formatFiles(root, { write = false } = {}) {
  const ignorePath = path.join(root, '.prettierignore');
  const differing = [];
  for (const file of candidateFiles(root)) {
    const filePath = path.join(root, file);
    // Git lists a file deleted from the working tree, a link and a nested repository's folder.
    if (!(await isRegularFile(filePath))) {
      continue;
    }
    const { ignored, inferredParser } = await prettier.getFileInfo(filePath, { ignorePath });
    if (ignored || !inferredParser) {
      continue;
    }
    const source = await readFile(filePath, 'utf8');
    const options = await prettier.resolveConfig(filePath, { editorconfig: true });
    let formatted;
    try {
      formatted = await prettier.format(source, { ...options, filepath: filePath });
    } catch (error) {
      throw new Error(`${file}: ${error.message}`, { cause: error });
    }
    if (formatted !== source) {
      differing.push(file);
      if (write) {
        await writeFile(filePath, formatted);
      }
    }
  }
  return differing;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const check = process.argv.includes('--check');
  const differing = await formatFiles(root, { write: !check });
  if (!check) {
    for (const file of differing) {
      console.log(file);
    }
    return;
  }
  if (differing.length > 0) {
    console.error(
      [
        `${differing.length} file(s) differ from Prettier's output:`,
        ...differing.map(file => `  ${file}`),
        'Run pnpm run format, or list a generated file in .prettierignore.'
      ].join('\n')
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
