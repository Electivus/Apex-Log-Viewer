import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// npm lists a new version before its tarball is served. For 0.6.0 the tarball returned 404 for about six and a
// half minutes after `npm publish` succeeded (#1650), so the limit leaves room for a slower registry.
export const TARBALL_WAIT_TIMEOUT_MS = 15 * 60_000;
const TARBALL_POLL_INTERVAL_MS = 15_000;

async function defaultFetchStatus(url) {
  const response = await fetch(url, { method: 'HEAD' });
  return response.status;
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function defaultRunCommand(args, options = {}) {
  const result = spawnSync('npm', args, {
    encoding: 'utf8',
    stdio: 'pipe',
    ...options
  });

  if (result.error) {
    throw result.error;
  }

  return result;
}

export function readPackageManifest(packageDir) {
  const manifestPath = path.join(packageDir, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (!manifest.name || !manifest.version) {
    throw new Error(`expected ${manifestPath} to declare both name and version`);
  }

  return {
    name: manifest.name,
    version: manifest.version
  };
}

function formatCommandError(prefix, result) {
  const details = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  return details ? `${prefix}\n${details}` : prefix;
}

function isNotFound(result) {
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
  return /\bE404\b|404 Not Found|No match found/i.test(output);
}

function viewFailure(name, version, result) {
  return new Error(
    formatCommandError(`npm view failed for ${name}@${version} with exit code ${result.status ?? 'null'}`, result)
  );
}

export function packageVersionExists(name, version, { runCommand = defaultRunCommand } = {}) {
  const result = runCommand(['view', `${name}@${version}`, 'version', '--json']);

  if (result.status === 0) {
    return true;
  }

  if (isNotFound(result)) {
    return false;
  }

  throw viewFailure(name, version, result);
}

function listedTarballUrl(name, version, runCommand) {
  // --prefer-online: the check before publishing cached a registry document that lacks this version.
  const result = runCommand(['view', `${name}@${version}`, 'dist.tarball', '--json', '--prefer-online']);

  if (result.status === 0) {
    return JSON.parse(result.stdout);
  }

  if (isNotFound(result)) {
    return undefined;
  }

  throw viewFailure(name, version, result);
}

export async function waitForServedTarball(
  name,
  version,
  {
    runCommand = defaultRunCommand,
    fetchStatus = defaultFetchStatus,
    sleep = defaultSleep,
    now = Date.now,
    logger = console
  } = {}
) {
  const deadline = now() + TARBALL_WAIT_TIMEOUT_MS;
  let tarballUrl;

  for (;;) {
    tarballUrl ??= listedTarballUrl(name, version, runCommand);

    if (tarballUrl && (await fetchStatus(tarballUrl)) === 200) {
      logger.log(`npm serves ${tarballUrl}.`);
      return tarballUrl;
    }

    if (now() >= deadline) {
      const minutes = TARBALL_WAIT_TIMEOUT_MS / 60_000;
      const state = tarballUrl
        ? `is listed on the registry, but its tarball ${tarballUrl} is not served yet`
        : 'is not listed on the registry yet';
      throw new Error(
        `${name}@${version} ${state} after ${minutes} minutes. Rerun this job: it skips the publish and waits again.`
      );
    }

    logger.log(tarballUrl ? `Waiting for npm to serve ${tarballUrl}.` : `Waiting for npm to list ${name}@${version}.`);
    await sleep(TARBALL_POLL_INTERVAL_MS);
  }
}

export async function publishPackageIfNeeded(
  packageDir,
  { tag = 'latest', access = 'public', runCommand = defaultRunCommand, logger = console, ...waitOptions } = {}
) {
  const resolvedPackageDir = path.resolve(packageDir);
  const { name, version } = readPackageManifest(resolvedPackageDir);
  let published = false;

  if (packageVersionExists(name, version, { runCommand })) {
    logger.log(`Skipping npm publish for ${name}@${version}; version already exists.`);
  } else {
    const result = runCommand(['publish', resolvedPackageDir, '--tag', tag, '--access', access], {
      stdio: 'inherit'
    });

    if (result.status !== 0) {
      throw new Error(
        formatCommandError(
          `npm publish failed for ${name}@${version} with exit code ${result.status ?? 'null'}`,
          result
        )
      );
    }

    logger.log(`Published ${name}@${version}.`);
    published = true;
  }

  const tarballUrl = await waitForServedTarball(name, version, { runCommand, logger, ...waitOptions });
  return { name, version, published, tarballUrl };
}

function parseArgs(argv) {
  const [packageDir, ...rest] = argv;

  if (!packageDir) {
    throw new Error(
      'usage: node scripts/publish-npm-package-if-needed.mjs <package-dir> [--tag <tag>] [--access <access>]'
    );
  }

  const options = {
    access: 'public',
    packageDir,
    tag: 'latest'
  };

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    const value = rest[index + 1];

    switch (arg) {
      case '--tag':
        if (!value) {
          throw new Error('missing value for --tag');
        }
        options.tag = value;
        index += 1;
        break;
      case '--access':
        if (!value) {
          throw new Error('missing value for --access');
        }
        options.access = value;
        index += 1;
        break;
      default:
        throw new Error(`unexpected argument: ${arg}`);
    }
  }

  return options;
}

export async function main(argv = process.argv.slice(2)) {
  const { packageDir, tag, access } = parseArgs(argv);
  await publishPackageIfNeeded(packageDir, { tag, access });
}

export function isDirectExecution(argvEntry, moduleUrl = import.meta.url) {
  return Boolean(argvEntry) && path.resolve(argvEntry) === fileURLToPath(moduleUrl);
}

if (isDirectExecution(process.argv[1])) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
