import assert from 'assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import proxyquire from 'proxyquire';

const proxyquireStrict = proxyquire.noCallThru().noPreserveCache();

// The real cross-spawn, unlike the other exec suites, which replace it: only the modules that need `vscode` are doubles.
function loadExec(): typeof import('../host/salesforce/exec') {
  return proxyquireStrict('../host/salesforce/exec', {
    '../utils/logger': { logTrace: () => undefined, logWarn: () => undefined },
    '../utils/localize': { localize: (_key: string, fallback: string) => fallback },
    '../../shared/telemetry': { safeSendEvent: () => undefined, safeSendException: () => undefined }
  }) as typeof import('../host/salesforce/exec');
}

// A program that prints a file kept next to it, then its first argument. On Windows it is a batch file, as `sf` is.
// The Salesforce CLI installer's `sf.cmd` finds its `node.exe` the same way, through `%~dp0`.
function writeProgram(binDir: string): void {
  if (process.platform === 'win32') {
    fs.writeFileSync(
      path.join(binDir, 'alv-probe.cmd'),
      ['@echo off', 'type "%~dp0marker"', 'echo arg=%~1', ''].join('\r\n')
    );
    return;
  }
  fs.writeFileSync(
    path.join(binDir, 'alv-probe'),
    ['#!/bin/sh', 'cat "$(dirname "$0")/marker"', 'echo "arg=$1"', ''].join('\n'),
    { mode: 0o755 }
  );
}

suite('salesforce exec starts a real program', () => {
  let root: string;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-exec-spawn-'));
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('a program found on the PATH reads the file next to it and gets an argument with a space whole, from another folder', async () => {
    const binDir = path.join(root, 'bin');
    const workDir = path.join(root, 'work');
    fs.mkdirSync(binDir);
    fs.mkdirSync(workDir);
    fs.writeFileSync(path.join(binDir, 'marker'), `own-folder-ok${os.EOL}`);
    writeProgram(binDir);
    // Windows names the variable `Path`; a second key in another case would leave which one wins to chance.
    const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
    const env = { ...process.env, [pathKey]: `${binDir}${path.delimiter}${process.env[pathKey] ?? ''}` };

    const { stdout } = await loadExec().execCommand('alv-probe', ['two words'], env, 30_000, undefined, workDir);

    assert.deepEqual(stdout.split(/\r?\n/).filter(Boolean), ['own-folder-ok', 'arg=two words']);
  });
});
