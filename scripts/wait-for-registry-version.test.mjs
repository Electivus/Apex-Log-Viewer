import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';
import { targetsFromVsixFiles, waitForRegistryVersion } from './wait-for-registry-version.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64'];
const VSIX_FILES = TARGETS.map(target => `apex-log-viewer-0.58.0-stable-${target}.vsix`);
const WORKFLOWS = {
  'release.yml': {
    versionExpression: '${{ needs.prepare_publish.outputs.version }}',
    version: '0.58.0',
    files: VSIX_FILES,
    openVsxPublish: 'Publish to Open VSX from VSIX artifact'
  },
  'prerelease.yml': {
    versionExpression: '${{ needs.prepare.outputs.version }}',
    version: '0.59.1',
    files: TARGETS.map(target => `apex-log-viewer-0.59.1-pre-20261206-1a2b3c4-${target}.vsix`),
    openVsxPublish: 'Publish pre-release to Open VSX from VSIX'
  }
};
const bashOnly = { skip: process.platform === 'win32' && 'runs Ubuntu workflow steps in bash' };

// Answers like the two registries, from a list of snapshots: poll N sees snapshots[N] (the last one repeats).
// A snapshot holds `marketplace`, the extensionquery version entries, and `openVsx`, the targets Open VSX serves.
const FAKE_REGISTRIES = `
const fs = require('node:fs');
let polls = { marketplace: 0, openVsx: 0 };
let clock = 0;
function snapshot(registry) {
  const { snapshots } = JSON.parse(fs.readFileSync(process.env.FAKE_REGISTRY_STATE, 'utf8'));
  return snapshots[Math.min(polls[registry], snapshots.length - 1)];
}
function reply(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
globalThis.fetch = async url => {
  if (url === 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery') {
    const versions = snapshot('marketplace').marketplace;
    polls.marketplace += 1;
    return reply(200, { results: [{ extensions: [{ versions }] }] });
  }
  const match = /^https:\\/\\/open-vsx\\.org\\/api\\/electivus\\/apex-log-viewer\\/([^/]+)\\/([^/]+)$/.exec(url);
  if (match) {
    const served = match[2] === process.env.VERSION && snapshot('openVsx').openVsx.includes(match[1]);
    if (match[1] === 'win32-x64') polls.openVsx += 1;
    return reply(served ? 200 : 404, {});
  }
  throw new Error('unexpected request ' + url);
};
Date.now = () => clock;
globalThis.setTimeout = (callback, ms) => {
  clock += ms;
  queueMicrotask(callback);
};
`;

function validated(version, targets, flags = 'validated') {
  return targets.map(targetPlatform => ({ version, targetPlatform, flags }));
}

function readWorkflow(workflow) {
  return yaml.parse(fs.readFileSync(path.join(repoRoot, '.github/workflows', workflow), 'utf8'));
}

function runWaitStep(workflow, jobName, stepName, snapshots) {
  const { versionExpression, version, files } = WORKFLOWS[workflow];
  const step = readWorkflow(workflow).jobs[jobName].steps.find(candidate => candidate.name === stepName);
  assert.ok(step, `expected ${workflow} ${jobName} to have the step "${stepName}"`);
  assert.equal(step.env.VERSION, versionExpression);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv-registry-wait-'));
  try {
    fs.mkdirSync(path.join(workDir, 'scripts'));
    fs.copyFileSync(
      path.join(repoRoot, 'scripts/wait-for-registry-version.mjs'),
      path.join(workDir, 'scripts/wait-for-registry-version.mjs')
    );
    for (const file of files) {
      fs.writeFileSync(path.join(workDir, file), 'vsix');
    }
    const preload = path.join(workDir, 'fake-registries.cjs');
    fs.writeFileSync(preload, FAKE_REGISTRIES);
    const statePath = path.join(workDir, 'registries.json');
    fs.writeFileSync(statePath, JSON.stringify({ snapshots }));

    const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
      cwd: workDir,
      env: {
        PATH: process.env.PATH,
        NODE_OPTIONS: `--require ${preload}`,
        FAKE_REGISTRY_STATE: statePath,
        VERSION: version
      },
      encoding: 'utf8',
      timeout: 30_000
    });
    assert.ifError(result.error);
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const MARKETPLACE = ['publish_marketplace', 'Wait until the Marketplace serves the version'];
const OPEN_VSX = ['publish_open_vsx', 'Wait until Open VSX serves the version'];

for (const [workflow, { version, openVsxPublish }] of Object.entries(WORKFLOWS)) {
  const escaped = version.replaceAll('.', '\\.');

  test(`${workflow} Marketplace publish job succeeds once every target is listed and validated`, bashOnly, () => {
    const run = runWaitStep(workflow, ...MARKETPLACE, [
      { marketplace: [] },
      { marketplace: validated(version, TARGETS, '') },
      { marketplace: validated(version, TARGETS) }
    ]);

    assert.equal(run.status, 0, run.output);
    assert.match(run.output, /win32-x64 \(listed, not validated/);
  });

  test(`${workflow} Marketplace publish job fails naming the targets the Marketplace never validates`, bashOnly, () => {
    const run = runWaitStep(workflow, ...MARKETPLACE, [
      { marketplace: [...validated(version, TARGETS.slice(0, 5)), ...validated(version, ['win32-x64'], '')] }
    ]);

    assert.notEqual(run.status, 0, run.output);
    assert.match(
      run.output,
      new RegExp(`does not serve ${escaped} after \\d+s for: win32-x64 \\(listed, not validated`)
    );
    assert.doesNotMatch(run.output.split('after')[1], /linux-x64/);
  });

  test(`${workflow} Open VSX publish job succeeds once every target answers 200`, bashOnly, () => {
    const run = runWaitStep(workflow, ...OPEN_VSX, [
      { openVsx: [] },
      { openVsx: TARGETS.slice(0, 2) },
      { openVsx: TARGETS }
    ]);

    assert.equal(run.status, 0, run.output);
  });

  test(`${workflow} Open VSX publish job fails naming the targets Open VSX never serves`, bashOnly, () => {
    const run = runWaitStep(workflow, ...OPEN_VSX, [{ openVsx: TARGETS.filter(target => target !== 'linux-arm64') }]);

    assert.notEqual(run.status, 0, run.output);
    assert.match(
      run.output,
      new RegExp(`Open VSX does not serve ${escaped} after \\d+s for: linux-arm64 \\(HTTP 404\\)$`, 'm')
    );
  });

  test(`${workflow} Open VSX wait runs only when the publish step had a token to publish with`, () => {
    const job = readWorkflow(workflow).jobs.publish_open_vsx;
    const publish = job.steps.findIndex(step => step.name === openVsxPublish);
    const wait = job.steps.findIndex(step => step.name === OPEN_VSX[1]);

    assert.ok(publish >= 0 && wait > publish, 'expected the wait to follow the publish');
    assert.equal(job.env.HAS_OVSX_PAT, "${{ secrets.OVSX_PAT != '' }}");
    assert.equal(job.steps[wait].if, "env.HAS_OVSX_PAT == 'true'");
  });

  for (const jobName of ['publish_marketplace', 'publish_open_vsx']) {
    test(`${workflow} ${jobName} job timeout leaves room for the 30-minute wait`, () => {
      const job = readWorkflow(workflow).jobs[jobName];

      assert.ok(job['timeout-minutes'] >= 40, `timeout-minutes is ${job['timeout-minutes']}`);
    });
  }
}

function fakeRegistry(responses) {
  const requests = [];
  let index = 0;
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (response instanceof Error) {
      throw response;
    }
    return { ok: response.status === 200, status: response.status, json: async () => response.body };
  };
  return { fetchImpl, requests };
}

function fakeClock() {
  let time = 0;
  return { now: () => time, sleep: async ms => void (time += ms), elapsed: () => time };
}

const quiet = { log() {} };

test('a rerun after the version is already validated returns on the first query', async () => {
  const clock = fakeClock();
  const { fetchImpl, requests } = fakeRegistry([
    { status: 200, body: { results: [{ extensions: [{ versions: validated('0.58.0', TARGETS) }] }] } }
  ]);

  await waitForRegistryVersion({
    registry: 'marketplace',
    version: '0.58.0',
    targets: TARGETS,
    fetchImpl,
    ...clock,
    logger: quiet
  });

  assert.equal(requests.length, 1);
  assert.equal(clock.elapsed(), 0);
  assert.deepEqual(JSON.parse(requests[0].init.body).filters[0].criteria, [
    { filterType: 7, value: 'electivus.apex-log-viewer' }
  ]);
});

test('another version validated for every target does not count', async () => {
  const clock = fakeClock();
  const { fetchImpl } = fakeRegistry([
    { status: 200, body: { results: [{ extensions: [{ versions: validated('0.57.3', TARGETS) }] }] } }
  ]);

  await assert.rejects(
    waitForRegistryVersion({
      registry: 'marketplace',
      version: '0.58.0',
      targets: ['linux-x64'],
      fetchImpl,
      ...clock,
      timeoutMs: 60_000,
      intervalMs: 30_000,
      logger: quiet
    }),
    /does not serve 0\.58\.0 after 60s for: linux-x64 \(not listed\)/
  );
});

test('a registry error or network failure is retried until the limit', async () => {
  const clock = fakeClock();
  const { fetchImpl, requests } = fakeRegistry([
    new Error('ECONNRESET'),
    { status: 503, body: {} },
    { status: 200, body: {} }
  ]);

  await waitForRegistryVersion({
    registry: 'open-vsx',
    version: '0.58.0',
    targets: ['linux-x64'],
    fetchImpl,
    ...clock,
    logger: quiet
  });

  assert.equal(requests.length, 3);
  assert.equal(requests[2].url, 'https://open-vsx.org/api/electivus/apex-log-viewer/linux-x64/0.58.0');
});

test('a request that never answers is cut at the deadline and reported', { timeout: 10_000 }, async () => {
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));

  await assert.rejects(
    waitForRegistryVersion({
      registry: 'open-vsx',
      version: '0.58.0',
      targets: ['linux-x64'],
      fetchImpl,
      ...fakeClock(),
      timeoutMs: 50,
      logger: quiet
    }),
    /does not serve 0\.58\.0 after 0s for: linux-x64 \(request failed: /
  );
});

test('the wait gives up after 30 minutes by default', async () => {
  const clock = fakeClock();
  const { fetchImpl } = fakeRegistry([{ status: 404, body: {} }]);

  await assert.rejects(
    waitForRegistryVersion({
      registry: 'open-vsx',
      version: '0.58.0',
      targets: ['linux-x64'],
      fetchImpl,
      ...clock,
      logger: quiet
    }),
    /after 1800s for: linux-x64 \(HTTP 404\)/
  );
  assert.ok(clock.elapsed() <= 30 * 60_000, `waited ${clock.elapsed()}ms`);
  assert.ok(clock.elapsed() >= 29 * 60_000, `waited ${clock.elapsed()}ms`);
});

test('targets come from the VSIX file names, and a name without one is refused', () => {
  assert.deepEqual(targetsFromVsixFiles(VSIX_FILES.map(file => `./${file}`)), TARGETS);
  assert.throws(() => targetsFromVsixFiles(['./apex-log-viewer-0.58.0.vsix']), /cannot read the target platform/);
  assert.throws(() => targetsFromVsixFiles([]), /no VSIX files/);
});
