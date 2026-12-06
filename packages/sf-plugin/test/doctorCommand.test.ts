import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { Config } from '@oclif/core';

import Doctor from '../src/commands/electivus/doctor.ts';
import { core } from '../src/core.ts';
import { isolateSalesforceHome } from './support/salesforceHome.ts';

const sfHome = isolateSalesforceHome();

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginManifest = JSON.parse(await fs.readFile(path.join(pluginRoot, 'package.json'), 'utf8')) as {
  version: string;
};

// `sf` loads the plugin, so a command's config describes `sf`, not the plugin.
const hostRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alv-doctor-host-'));
await fs.writeFile(
  path.join(hostRoot, 'package.json'),
  JSON.stringify({ name: '@salesforce/cli', version: '2.0.0-host', oclif: { bin: 'sf' } })
);
const config = await Config.load({ root: hostRoot });

test.after(async () => {
  await core.dispose();
  await fs.rm(hostRoot, { recursive: true, force: true });
});

function withNpmPackageVersion(t: test.TestContext, value: string | undefined): void {
  const previous = process.env.npm_package_version;
  if (value === undefined) delete process.env.npm_package_version;
  else process.env.npm_package_version = value;
  t.after(() => {
    if (previous === undefined) delete process.env.npm_package_version;
    else process.env.npm_package_version = previous;
  });
}

const doctor = () => new Doctor(['--json', '--workspace-root', sfHome], config).run();

test('doctor reports the version of the installed plugin', async t => {
  // `sf` sets no npm_package_version.
  withNpmPackageVersion(t, undefined);

  const result = await doctor();

  assert.equal(result.runtimeVersion, pluginManifest.version);
});

test("doctor reports the plugin's version when sf runs in a project's npm script", async t => {
  // npm and pnpm set npm_package_version to the version of the project that runs the script.
  withNpmPackageVersion(t, '7.7.7');

  const result = await doctor();

  assert.equal(result.runtimeVersion, pluginManifest.version);
});
