#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PUBLISHER = 'electivus';
const EXTENSION = 'apex-log-viewer';
const MARKETPLACE_QUERY_URL = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const OPEN_VSX_API_URL = 'https://open-vsx.org/api';
const FILTER_EXTENSION_NAME = 7;
const FLAG_INCLUDE_VERSIONS = 1;

const TIMEOUT_MS = 30 * 60_000;
const INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 60_000;

const VSIX_TARGET = /-((?:win32|linux|alpine|darwin)-(?:x64|arm64|armhf)|web)\.vsix$/;

// Each registry answers, per target, whether it serves the version, and if not, why.
const REGISTRIES = {
  marketplace: {
    name: 'VS Code Marketplace',
    async check(version, targets, fetchImpl, signal) {
      const response = await fetchImpl(MARKETPLACE_QUERY_URL, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=3.0-preview.1' },
        body: JSON.stringify({
          filters: [
            {
              criteria: [{ filterType: FILTER_EXTENSION_NAME, value: `${PUBLISHER}.${EXTENSION}` }],
              pageNumber: 1,
              pageSize: 1
            }
          ],
          flags: FLAG_INCLUDE_VERSIONS
        })
      });
      if (!response.ok) {
        return new Map(targets.map(target => [target, `extensionquery answered HTTP ${response.status}`]));
      }
      const json = await response.json();
      const versions = json?.results?.[0]?.extensions?.[0]?.versions ?? [];
      return new Map(
        targets.map(target => {
          const entry = versions.find(
            candidate => candidate.version === version && candidate.targetPlatform === target
          );
          if (!entry) {
            return [target, 'not listed'];
          }
          const flags = String(entry.flags ?? '')
            .split(',')
            .map(flag => flag.trim());
          return [
            target,
            flags.includes('validated') ? null : `listed, not validated (flags: ${entry.flags || 'none'})`
          ];
        })
      );
    }
  },
  'open-vsx': {
    name: 'Open VSX',
    async check(version, targets, fetchImpl, signal) {
      const states = await Promise.all(
        targets.map(async target => {
          const response = await fetchImpl(`${OPEN_VSX_API_URL}/${PUBLISHER}/${EXTENSION}/${target}/${version}`, {
            headers: { Accept: 'application/json' },
            signal
          });
          return [target, response.ok ? null : `HTTP ${response.status}`];
        })
      );
      return new Map(states);
    }
  }
};

export function targetsFromVsixFiles(files) {
  if (files.length === 0) {
    throw new Error('no VSIX files given');
  }
  return files.map(file => {
    const match = VSIX_TARGET.exec(path.basename(file));
    if (!match) {
      throw new Error(`cannot read the target platform from ${file}`);
    }
    return match[1];
  });
}

export async function waitForRegistryVersion({
  registry,
  version,
  targets,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = TIMEOUT_MS,
  intervalMs = INTERVAL_MS,
  logger = console
}) {
  const definition = REGISTRIES[registry];
  if (!definition) {
    throw new Error(`unknown registry ${registry}; expected one of ${Object.keys(REGISTRIES).join(', ')}`);
  }
  const deadline = now() + timeoutMs;
  for (;;) {
    let missing;
    try {
      const signal = AbortSignal.timeout(Math.max(1, Math.min(deadline - now(), REQUEST_TIMEOUT_MS)));
      const states = await definition.check(version, targets, fetchImpl, signal);
      missing = [...states].filter(([, reason]) => reason !== null);
    } catch (error) {
      missing = targets.map(target => [target, `request failed: ${error instanceof Error ? error.message : error}`]);
    }
    if (missing.length === 0) {
      logger.log(`${definition.name} serves ${version} for ${targets.join(', ')}.`);
      return;
    }
    const summary = missing.map(([target, reason]) => `${target} (${reason})`).join(', ');
    if (now() + intervalMs > deadline) {
      throw new Error(
        `${definition.name} does not serve ${version} after ${Math.round(timeoutMs / 1000)}s for: ${summary}`
      );
    }
    logger.log(
      `${definition.name} does not serve ${version} yet for: ${summary}. Checking again in ${intervalMs / 1000}s.`
    );
    await sleep(intervalMs);
  }
}

export async function main([registry, version, ...files]) {
  if (!registry || !version) {
    throw new Error(
      'usage: node scripts/wait-for-registry-version.mjs <marketplace|open-vsx> <version> <vsix files...>'
    );
  }
  await waitForRegistryVersion({ registry, version, targets: targetsFromVsixFiles(files) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
