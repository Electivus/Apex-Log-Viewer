import { ensureScratchOrg } from '../scratchOrg';
import { runSfJson } from '../sfCli';
import { assertToolingReady, getOrgAuth, primeOrgAuthCache } from '../tooling';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fetchUrl, textOf } from '../text';

jest.mock('../sfCli', () => ({
  runSfJson: jest.fn()
}));

jest.mock('../tooling', () => ({
  getOrgAuth: jest.fn(),
  assertToolingReady: jest.fn(),
  primeOrgAuthCache: jest.fn()
}));

const runSfJsonMock = jest.mocked(runSfJson);
const getOrgAuthMock = jest.mocked(getOrgAuth);
const assertToolingReadyMock = jest.mocked(assertToolingReady);
const primeOrgAuthCacheMock = jest.mocked(primeOrgAuthCache);

// Each JWT session runs scripts/devhub-identity-credentials.js `secureDirectory`, which on Windows starts
// powershell.exe to set the key directory's ACL, and these tests also generate an RSA key. A test takes about
// 1 s on a Windows runner and has passed Jest's default 5 s on a loaded one, so they get 30 s.
jest.setTimeout(30_000);

const fixturePrivateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
}).privateKey;

const FALLBACK_DEV_HUB_ALIASES = ['DevHubElectivus', 'DevHub', 'ElectivusDevHub', 'InsuranceOrgTrialCreme6DevHub'];

function mockScratchSf(handler: Parameters<typeof runSfJsonMock.mockImplementation>[0]): void {
  runSfJsonMock.mockImplementation(async (args, options) => {
    if (args.slice(0, 3).join(' ') === 'org login jwt') {
      return { status: 0, result: { username: 'devhub@example.com' } };
    }
    if (args.slice(0, 3).join(' ') === 'org auth show-sfdx-auth-url' && process.env.SF_SCRATCH_STRATEGY !== 'pool') {
      return { status: 0, result: { sfdxAuthUrl: 'force://PlatformCLI::fixture-refresh@scratch.example.com' } };
    }
    const inputFile = args[args.indexOf('--sfdx-url-file') + 1];
    if (
      args.slice(0, 3).join(' ') === 'org login sfdx-url' &&
      inputFile &&
      path.basename(path.dirname(inputFile)).startsWith('alv-devhub-jwt-')
    ) {
      return { status: 0, result: { username: `${args[args.indexOf('--alias') + 1]}@example.com` } };
    }
    if (args.slice(0, 2).join(' ') === 'org logout' && args.some(value => value.endsWith('@example.com'))) {
      return { status: 0, result: {} };
    }
    return handler!(args, options);
  });
}

function createJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as Response;
}

function isPoolConfigQuery(url: string): boolean {
  return (
    url.includes('/services/data/v60.0/query/?q=SELECT%20SnapshotName__c%2C%20DefinitionHash__c%2C%20SeedVersion__c') &&
    url.includes('FROM%20ALV_ScratchOrgPool__c')
  );
}

function createPoolConfigResponse(body: Record<string, unknown> = {}): Response {
  return createJsonResponse({
    totalSize: 1,
    done: true,
    records: [
      {
        SnapshotName__c: null,
        DefinitionHash__c: null,
        SeedVersion__c: 'alv-e2e-baseline-v1',
        ...body
      }
    ]
  });
}

function createDevHubDisplayResult(): Record<string, unknown> {
  return {
    status: 0,
    result: {
      status: 'Active',
      accessToken: 'devhub-token',
      instanceUrl: 'https://devhub.example.com',
      username: 'devhub@example.com'
    }
  };
}

describe('ensureScratchOrg', () => {
  const originalEnv = { ...process.env };
  let consoleInfoSpy: jest.SpiedFunction<typeof console.info>;
  let consoleWarnSpy: jest.SpiedFunction<typeof console.warn>;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      CI: 'false',
      GITHUB_ACTIONS: 'false',
      SF_DEVHUB_ALIAS: 'CachedDevHub',
      SF_DEVHUB_CLIENT_ID: 'test-client',
      SF_DEVHUB_USERNAME: 'devhub@example.com',
      SF_DEVHUB_LOGIN_URL: 'https://login.salesforce.com',
      SF_DEVHUB_PRIVATE_KEY: fixturePrivateKey,
      SF_SCRATCH_ALIAS: 'ALV_E2E_Scratch',
      SF_TEST_KEEP_ORG: '1'
    };
    delete process.env.SF_DEVHUB_AUTH_URL;
    delete process.env.SF_DEVHUB_PRIVATE_KEY_FILE;
    delete process.env.SF_SCRATCH_STRATEGY;
    delete process.env.SF_SCRATCH_POOL_NAME;
    delete process.env.SFDX_AUTH_URL;
    runSfJsonMock.mockReset();
    getOrgAuthMock.mockReset();
    assertToolingReadyMock.mockReset();
    primeOrgAuthCacheMock.mockReset();

    getOrgAuthMock.mockResolvedValue({
      accessToken: 'devhub-token',
      instanceUrl: 'https://devhub.example.com',
      username: 'devhub@example.com',
      apiVersion: '60.0'
    });
    assertToolingReadyMock.mockResolvedValue(undefined);

    consoleInfoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected fetch call.');
    });
  });

  afterEach(() => {
    consoleInfoSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test.each(['success', 'delete-failure'])(
    'JWT runner creates through PlatformCLI and releases its key after scratch cleanup: %s',
    async outcome => {
      process.env.SF_DEVHUB_CLIENT_ID = 'test-eca-client';
      process.env.SF_DEVHUB_USERNAME = 'selected@example.com';
      process.env.SF_DEVHUB_LOGIN_URL = 'https://login.salesforce.com';
      process.env.SF_DEVHUB_PRIVATE_KEY = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' }
      }).privateKey;
      process.env.CI = 'true';
      process.env.SF_TEST_KEEP_ORG = '0';
      let keyFile = '';
      let scratchCreated = false;
      let scratchDeleted = false;
      runSfJsonMock.mockImplementation(async (args, options) => {
        expect(options?.env?.SF_DEVHUB_PRIVATE_KEY).toBeUndefined();
        if (args.slice(0, 3).join(' ') === 'org login jwt') {
          keyFile = args[args.indexOf('--jwt-key-file') + 1]!;
          expect(readFileSync(keyFile, 'utf8')).toBe(process.env.SF_DEVHUB_PRIVATE_KEY?.trim());
          expect(options?.env?.SF_SCRATCH_SIGNUP_CONNECTED_APP).toBeUndefined();
          return { status: 0, result: { username: 'selected@example.com' } };
        }
        if (args.slice(0, 2).join(' ') === 'org display') {
          throw new Error('Scratch alias does not exist');
        }
        if (args.slice(0, 3).join(' ') === 'org create scratch') {
          expect(args[args.indexOf('--target-dev-hub') + 1]).toBe('selected@example.com');
          expect(options?.env?.SF_SCRATCH_SIGNUP_CONNECTED_APP).toBe('PlatformCLI');
          expect(options?.env?.SF_SCRATCH_SIGNUP_CALLBACK_URL).toBe('http://localhost:1717/OauthRedirect');
          expect(options?.env?.[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']).toBe(path.dirname(keyFile));
          scratchCreated = true;
          return { status: 0 };
        }
        if (args.includes('show-sfdx-auth-url')) {
          expect(options?.env?.[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']).toBe(path.dirname(keyFile));
          return { status: 0, result: { sfdxAuthUrl: 'force://PlatformCLI::fixture-refresh@test.example.com' } };
        }
        if (args.includes('sfdx-url')) {
          expect(options?.env?.[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']).toBe(
            process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']
          );
          return { status: 0, result: { username: 'scratch@example.com' } };
        }
        if (args.slice(0, 3).join(' ') === 'org delete scratch') {
          expect(existsSync(keyFile)).toBe(true);
          expect(options?.env?.[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']).toBe(path.dirname(keyFile));
          if (outcome === 'delete-failure') throw new Error('untrusted-credential-from-cli');
          scratchDeleted = true;
          return { status: 0 };
        }
        if (args[1] === 'logout') {
          expect(scratchDeleted).toBe(true);
          expect(args[args.indexOf('--target-org') + 1]).toBe('scratch@example.com');
          expect(options?.env?.[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']).toBe(
            process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME']
          );
          return { status: 0 };
        }
        throw new Error('Unexpected CLI operation');
      });
      const result = await ensureScratchOrg();
      try {
        expect(result.devHubAlias).toBe('selected@example.com');
        expect(scratchCreated).toBe(true);
        expect(assertToolingReadyMock).toHaveBeenCalled();
      } finally {
        if (outcome === 'delete-failure') {
          await expect(result.cleanup()).rejects.toThrow('Scratch cleanup failed');
        } else await result.cleanup();
      }
      expect(scratchDeleted).toBe(outcome === 'success');
      expect(existsSync(keyFile)).toBe(false);
      expect(process.env.SF_SCRATCH_SIGNUP_CONNECTED_APP).toBeUndefined();
    }
  );

  test('direct scratch readiness failure still deletes the created scratch', async () => {
    process.env.SF_TEST_KEEP_ORG = '0';
    let scratchDeleted = false;
    const clock = jest.spyOn(Date, 'now');
    mockScratchSf(async args => {
      if (args.slice(0, 2).join(' ') === 'org display' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }
      if (args.slice(0, 2).join(' ') === 'org display') throw new Error('Scratch absent');
      if (args.slice(0, 3).join(' ') === 'org create scratch') {
        clock.mockReturnValueOnce(0).mockReturnValue(300_000);
        return { status: 0 };
      }
      if (args.slice(0, 3).join(' ') === 'org delete scratch') {
        scratchDeleted = true;
        return { status: 0 };
      }
      throw new Error('Unexpected command');
    });
    try {
      await expect(ensureScratchOrg()).rejects.toThrow(/not ready|Scratch setup failed/);
      expect(scratchDeleted).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  test('fails before any scratch lookup when dev hub config is missing', async () => {
    process.env = {
      ...originalEnv,
      CI: 'false',
      GITHUB_ACTIONS: 'false',
      SF_SCRATCH_ALIAS: 'ALV_E2E_Scratch',
      SF_TEST_KEEP_ORG: '1'
    };

    for (const field of ['CLIENT_ID', 'USERNAME', 'LOGIN_URL', 'PRIVATE_KEY', 'PRIVATE_KEY_FILE']) {
      delete process.env[`SF_DEVHUB_${field}`];
    }
    delete process.env.SF_DEVHUB_ALIAS;
    delete process.env.SF_DEVHUB_AUTH_URL;

    await expect(ensureScratchOrg()).rejects.toThrow('Local real-org tests require SF_DEVHUB_ALIAS');
    expect(runSfJsonMock).not.toHaveBeenCalled();
  });

  test('local run creates and deletes the scratch through SF_DEVHUB_ALIAS without JWT', async () => {
    for (const field of ['CLIENT_ID', 'USERNAME', 'LOGIN_URL', 'PRIVATE_KEY']) delete process.env[`SF_DEVHUB_${field}`];
    process.env.SF_TEST_KEEP_ORG = '0';
    const homeField = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
    let scratchExists = false;
    let scratchDeleted = false;
    runSfJsonMock.mockImplementation(async (args, options) => {
      expect(options?.env?.[homeField] ?? process.env[homeField]).toBe(process.env[homeField]);
      if (args.slice(0, 2).join(' ') === 'org display' && args.includes('CachedDevHub')) {
        return { status: 0, result: { username: 'developer@example.com' } };
      }
      if (args.slice(0, 2).join(' ') === 'org display' && args.includes('ALV_E2E_Scratch')) {
        if (!scratchExists) throw new Error('Scratch alias does not exist');
        return { status: 0, result: { status: 'Active', expirationDate: '2099-03-07' } };
      }
      if (args.slice(0, 3).join(' ') === 'org create scratch') {
        expect(args[args.indexOf('--target-dev-hub') + 1]).toBe('CachedDevHub');
        expect(options?.env?.SF_SCRATCH_SIGNUP_CONNECTED_APP).toBe('PlatformCLI');
        scratchExists = true;
        return { status: 0, result: {} };
      }
      if (args.slice(0, 3).join(' ') === 'org delete scratch') {
        expect(args[args.indexOf('--target-org') + 1]).toBe('ALV_E2E_Scratch');
        scratchDeleted = true;
        return { status: 0, result: {} };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      devHubAlias: 'CachedDevHub',
      scratchAlias: 'ALV_E2E_Scratch',
      created: true,
      strategy: 'single'
    });
    const commands = runSfJsonMock.mock.calls.map(([args]) => args.slice(0, 3).join(' '));
    expect(commands).not.toContain('org login jwt');
    expect(commands).not.toContain('org auth show-sfdx-auth-url');
    expect(commands).not.toContain('org login sfdx-url');
    await scratch.cleanup();
    expect(scratchDeleted).toBe(true);
  });

  test('rejects an unauthenticated SF_DEVHUB_ALIAS before any scratch lookup', async () => {
    for (const field of ['CLIENT_ID', 'USERNAME', 'LOGIN_URL', 'PRIVATE_KEY']) delete process.env[`SF_DEVHUB_${field}`];
    runSfJsonMock.mockRejectedValue(new Error('NamedOrgNotFoundError'));

    await expect(ensureScratchOrg()).rejects.toThrow(
      "SF_DEVHUB_ALIAS 'CachedDevHub' is not authenticated in the Salesforce CLI."
    );
    expect(runSfJsonMock).toHaveBeenCalledTimes(1);
    expect(runSfJsonMock).toHaveBeenCalledWith(['org', 'display', '--target-org', 'CachedDevHub'], expect.any(Object));
  });

  test('recreates a scratch org using the configured JWT identity', async () => {
    let scratchDisplayCount = 0;

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_Scratch')) {
        scratchDisplayCount += 1;
        if (scratchDisplayCount === 1) {
          return {
            status: 0,
            result: {
              status: 'Deleted',
              expirationDate: '2026-03-07',
              alias: 'ALV_E2E_Scratch'
            }
          };
        }

        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            alias: 'ALV_E2E_Scratch'
          }
        };
      }

      if (args[0] === 'org' && args[1] === 'logout' && args.includes('ALV_E2E_Scratch')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'alias' && args[1] === 'unset' && args.includes('ALV_E2E_Scratch')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'create' && args[2] === 'scratch' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'data' && args[1] === 'query') {
        return {
          status: 0,
          result: {
            records: [{ Id: '7dl000000000001AAA' }]
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      devHubAlias: 'devhub@example.com',
      scratchAlias: 'ALV_E2E_Scratch',
      created: true,
      strategy: 'single'
    });
    expect(runSfJsonMock).toHaveBeenCalledWith(['org', 'logout', '--target-org', 'ALV_E2E_Scratch', '--no-prompt']);
    expect(runSfJsonMock).toHaveBeenCalledWith(['alias', 'unset', 'ALV_E2E_Scratch']);
    expect(runSfJsonMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        'org',
        'create',
        'scratch',
        '--target-dev-hub',
        'devhub@example.com',
        '--alias',
        'ALV_E2E_Scratch'
      ]),
      expect.any(Object)
    );

    const displayAliases = runSfJsonMock.mock.calls
      .filter(([args]) => args[0] === 'org' && args[1] === 'display' && args.includes('--target-org'))
      .map(([args]) => args[args.indexOf('--target-org') + 1]);
    for (const fallbackAlias of FALLBACK_DEV_HUB_ALIASES) {
      expect(displayAliases).not.toContain(fallbackAlias);
    }

    expect(consoleInfoSpy).toHaveBeenCalledWith("[e2e] scratch org created for alias 'ALV_E2E_Scratch'.");
    await scratch.cleanup();
  });

  test('reuses an active scratch org when the alias is still valid', async () => {
    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_Scratch')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            alias: 'ALV_E2E_Scratch'
          }
        };
      }

      if (args[0] === 'data' && args[1] === 'query') {
        return {
          status: 0,
          result: {
            records: [{ Id: '7dl000000000001AAA' }]
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      devHubAlias: 'devhub@example.com',
      scratchAlias: 'ALV_E2E_Scratch',
      created: false,
      strategy: 'single'
    });
    expect(runSfJsonMock).not.toHaveBeenCalledWith(
      expect.arrayContaining(['org', 'create', 'scratch']),
      expect.anything()
    );
    expect(consoleInfoSpy).toHaveBeenCalledWith("[e2e] scratch org reused for alias 'ALV_E2E_Scratch'.");
    await scratch.cleanup();
  });

  test('fails immediately when JWT authentication is rejected despite cached auth', async () => {
    runSfJsonMock.mockRejectedValue(new Error('invalid_grant sensitive-response'));
    await expect(ensureScratchOrg()).rejects.toThrow('Dev Hub JWT login failed');
    expect(runSfJsonMock).toHaveBeenCalledTimes(1);
    expect(runSfJsonMock).toHaveBeenCalledWith(expect.arrayContaining(['org', 'login', 'jwt']), expect.any(Object));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // A local run with no JWT input at all uses SF_DEVHUB_ALIAS; see the alias tests above.
  test.each(
    ['single', 'pool'].flatMap(strategy =>
      ['true', 'false'].flatMap(ci =>
        ['missing', 'partial', 'malformed']
          .filter(input => ci === 'true' || input !== 'missing')
          .map(input => ({ strategy, ci, input }))
      )
    )
  )(
    'fails before $strategy mutations with $input JWT (CI=$ci) despite cached alias and legacy URL',
    async ({ strategy, ci, input }) => {
      process.env.CI = ci;
      process.env.GITHUB_ACTIONS = ci;
      process.env.SF_SCRATCH_STRATEGY = strategy;
      process.env.SF_DEVHUB_AUTH_URL = 'force://PlatformCLI::legacy-secret@scratch.example.com';
      if (input === 'malformed') process.env.SF_DEVHUB_PRIVATE_KEY = 'invalid-private-fixture';
      else {
        for (const field of ['USERNAME', 'LOGIN_URL', 'PRIVATE_KEY', 'PRIVATE_KEY_FILE'])
          delete process.env[`SF_DEVHUB_${field}`];
        if (input === 'missing') delete process.env.SF_DEVHUB_CLIENT_ID;
      }
      await expect(ensureScratchOrg()).rejects.toThrow(/JWT configuration|Invalid SF_DEVHUB_PRIVATE_KEY/);
      expect(runSfJsonMock).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  test('fails on scratch signup limit without trying another dev hub alias', async () => {
    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_Scratch')) {
        throw new Error('NamedOrgNotFoundError: No authorization information found for ALV_E2E_Scratch.');
      }

      if (args[0] === 'org' && args[1] === 'create' && args[2] === 'scratch' && args.includes('devhub@example.com')) {
        throw new Error(
          'LIMIT_EXCEEDED: The signup request failed because this organization has reached its daily scratch org signup limit'
        );
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    await expect(ensureScratchOrg()).rejects.toThrow(
      "Scratch setup failed for 'ALV_E2E_Scratch'. LIMIT_EXCEEDED: Check Dev Hub scratch signup limits."
    );

    const createScratchCalls = runSfJsonMock.mock.calls.filter(
      ([args]) => args[0] === 'org' && args[1] === 'create' && args[2] === 'scratch'
    );
    expect(createScratchCalls).toHaveLength(1);
    expect(createScratchCalls[0]?.[0]).toEqual(
      expect.arrayContaining(['org', 'create', 'scratch', '--target-dev-hub', 'devhub@example.com'])
    );

    const allArgs = runSfJsonMock.mock.calls.flatMap(([args]) => args);
    for (const fallbackAlias of FALLBACK_DEV_HUB_ALIASES) {
      expect(allArgs).not.toContain(fallbackAlias);
    }
  });

  test('reuses a pooled scratch org via sfdx auth URL and releases the lease on cleanup', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';
    getOrgAuthMock.mockImplementation(async targetOrg =>
      targetOrg === 'ALV_E2E_POOL_01'
        ? {
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot01.scratch.my.salesforce.com',
            username: 'slot01@example.com',
            apiVersion: '60.0'
          }
        : {
            accessToken: 'devhub-token',
            instanceUrl: 'https://devhub.example.com',
            username: 'devhub@example.com',
            apiVersion: '60.0'
          }
    );

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-01',
          scratchAlias: 'ALV_E2E_POOL_01',
          leaseToken: 'lease-123',
          needsCreate: false,
          scratchUsername: 'slot01@example.com',
          scratchLoginUrl: 'https://slot01.scratch.my.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot01-auth@scratch.example.com',
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('ALV_E2E_POOL_01')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_01')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot01.scratch.my.salesforce.com',
            username: 'slot01@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot01-auth-updated@scratch.example.com'
          }
        };
      }

      if (args[0] === 'org' && args[1] === 'auth' && args[2] === 'show-sfdx-auth-url') {
        return { status: 0, result: { sfdxAuthUrl: 'force://PlatformCLI::slot01-auth-updated@scratch.example.com' } };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      devHubAlias: 'devhub@example.com',
      scratchAlias: 'ALV_E2E_POOL_01',
      created: false,
      strategy: 'pool',
      slotKey: 'slot-01',
      leaseToken: 'lease-123'
    });
    expect(primeOrgAuthCacheMock).toHaveBeenCalledWith('ALV_E2E_POOL_01', {
      accessToken: 'scratch-token',
      instanceUrl: 'https://slot01.scratch.my.salesforce.com',
      username: 'slot01@example.com',
      apiVersion: '60.0'
    });
    expect(assertToolingReadyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: 'scratch-token',
        instanceUrl: 'https://slot01.scratch.my.salesforce.com'
      }),
      { timeoutMs: 30000 }
    );

    await scratch.cleanup();

    const releaseCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/release')
    );
    expect(releaseCall).toBeDefined();
    const releaseBody = JSON.parse(textOf(releaseCall?.[1]?.body || '{}'));
    expect(releaseBody.scratchAuthUrl).toBe('force://PlatformCLI::slot01-auth-updated@scratch.example.com');
  });

  test('uses the pool definition hash for acquire and finalize when one is configured', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async (input, init) => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse({ DefinitionHash__c: 'pool-hash-123' });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-01',
          scratchAlias: 'ALV_E2E_POOL_01',
          leaseToken: 'lease-123',
          needsCreate: false,
          scratchUsername: 'slot01@example.com',
          scratchLoginUrl: 'https://slot01.scratch.my.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot01-auth@scratch.example.com',
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('ALV_E2E_POOL_01')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_01')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot01.scratch.my.salesforce.com',
            username: 'slot01@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot01-auth-updated@scratch.example.com'
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();
    await scratch.cleanup();

    const acquireCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')
    );
    expect(acquireCall).toBeDefined();
    const acquireBody = JSON.parse(textOf(acquireCall?.[1]?.body || '{}'));
    expect(acquireBody.definitionHash).toBe('pool-hash-123');

    const finalizeCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')
    );
    expect(finalizeCall).toBeDefined();
    const finalizeBody = JSON.parse(textOf(finalizeCall?.[1]?.body || '{}'));
    expect(finalizeBody.definitionHash).toBe('pool-hash-123');
  });

  test.each([
    ['the alias', 'a retired slot', true],
    ['the alias', 'a slot whose credential no longer works', false],
    ['a local JWT identity', 'a retired slot', true],
    ['a local JWT identity', 'a slot whose credential no longer works', false]
  ])('outside CI, %s leaves %s as it was instead of recreating it', async (identity, _slot, needsCreate) => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';
    if (identity === 'the alias') {
      for (const field of ['CLIENT_ID', 'USERNAME', 'LOGIN_URL', 'PRIVATE_KEY']) {
        delete process.env[`SF_DEVHUB_${field}`];
      }
    }
    const storedAuthUrl = 'force://PlatformCLI::slot04-auth@scratch.example.com';
    let released: Record<string, unknown> | undefined;
    fetchSpy.mockImplementation(async (input, options) => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) return createPoolConfigResponse();
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-04',
          scratchAlias: 'ALV_E2E_POOL_04',
          leaseToken: 'lease-local',
          needsCreate,
          scratchAuthUrl: storedAuthUrl,
          scratchOrgInfoId: '2SR000000000004AAA',
          activeScratchOrgId: '0SO000000000004AAA'
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        released = JSON.parse(textOf(options?.body));
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected ${options?.method ?? 'GET'} ${url}`);
    });
    mockScratchSf(async args => {
      const command = args.slice(0, 3).join(' ');
      if (command === 'org login sfdx-url') throw new Error('The stored credential no longer works.');
      if (args.slice(0, 2).join(' ') === 'org display' || args.slice(0, 2).join(' ') === 'org logout') {
        return { status: 0, result: { username: 'devhub@example.com' } };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    await expect(ensureScratchOrg()).rejects.toThrow(/slot-04.*only CI may create/);

    expect(released).toMatchObject({
      slotKey: 'slot-04',
      leaseToken: 'lease-local',
      success: true,
      needsRecreate: false,
      scratchAuthUrl: storedAuthUrl,
      lastRunResult: 'recreate-refused',
      errorMessage: expect.stringContaining('only CI may create')
    });
  });

  test('creates a pooled scratch org when the acquired slot requires recreation', async () => {
    process.env.CI = 'true';
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.includes('FROM%20ScratchOrgInfo')) {
        return createJsonResponse({ done: true, records: [] });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-02',
          scratchAlias: 'ALV_E2E_POOL_02',
          leaseToken: 'lease-create',
          needsCreate: true,
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'logout' && args.includes('ALV_E2E_POOL_02')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'alias' && args[1] === 'unset' && args.includes('ALV_E2E_POOL_02')) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        args[1] === 'create' &&
        args[2] === 'scratch' &&
        args.includes('--target-dev-hub') &&
        args.includes('devhub@example.com') &&
        args.includes('ALV_E2E_POOL_02')
      ) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        (args[1] === 'display' || args[2] === 'show-sfdx-auth-url') &&
        args.includes('ALV_E2E_POOL_02')
      ) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot02.scratch.my.salesforce.com',
            username: 'slot02@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot02-auth@scratch.example.com'
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      scratchAlias: 'ALV_E2E_POOL_02',
      created: true,
      strategy: 'pool',
      slotKey: 'slot-02',
      leaseToken: 'lease-create'
    });
    expect(runSfJsonMock).toHaveBeenCalledWith(['org', 'logout', '--target-org', 'ALV_E2E_POOL_02', '--no-prompt']);
    expect(runSfJsonMock).toHaveBeenCalledWith(['alias', 'unset', 'ALV_E2E_POOL_02']);
    expect(runSfJsonMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        'org',
        'create',
        'scratch',
        '--target-dev-hub',
        'devhub@example.com',
        '--alias',
        'ALV_E2E_POOL_02'
      ]),
      expect.any(Object)
    );

    const acquireCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')
    );
    expect(acquireCall).toBeDefined();
    const acquireBody = JSON.parse(textOf(acquireCall?.[1]?.body || '{}'));
    expect(acquireBody.poolKey).toBe('alv-e2e');
    expect(acquireBody.seedVersion).toBe('alv-e2e-baseline-v1');

    const finalizeCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')
    );
    expect(finalizeCall).toBeDefined();
    const finalizeBody = JSON.parse(textOf(finalizeCall?.[1]?.body || '{}'));
    expect(finalizeBody.created).toBe(true);
    expect(finalizeBody.scratchAuthUrl).toBe('force://PlatformCLI::slot02-auth@scratch.example.com');

    await scratch.cleanup();
  });

  test('recreates a pooled scratch org when the stored scratch auth URL is stale', async () => {
    process.env.CI = 'true';
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-03',
          scratchAlias: 'ALV_E2E_POOL_03',
          leaseToken: 'lease-stale',
          needsCreate: false,
          scratchUsername: 'slot03@example.com',
          scratchLoginUrl: 'https://slot03.scratch.my.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot03-stale-auth@scratch.example.com',
          scratchOrgInfoId: '2SR000000000001AAA',
          activeScratchOrgId: '0SO000000000001AAA',
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      if (url.includes('/sobjects/ScratchOrgInfo/2SR000000000001AAA')) {
        return createJsonResponse({ Id: '2SR000000000001AAA', Status: 'Active' });
      }
      if (decodeURIComponent(url).includes('FROM ScratchOrgInfo')) {
        return createJsonResponse({ done: true, records: [{ Id: '2SR000000000001AAA' }] });
      }
      if (url.includes('/services/data/v60.0/sobjects/ActiveScratchOrg/0SO000000000001AAA')) {
        return {
          ok: true,
          status: 204,
          text: async () => ''
        } as Response;
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('ALV_E2E_POOL_03')) {
        throw new Error('INVALID_SFDX_AUTH_URL: expired refresh token');
      }

      if (args[0] === 'org' && args[1] === 'logout' && args.includes('ALV_E2E_POOL_03')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'alias' && args[1] === 'unset' && args.includes('ALV_E2E_POOL_03')) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        args[1] === 'create' &&
        args[2] === 'scratch' &&
        args.includes('--target-dev-hub') &&
        args.includes('devhub@example.com') &&
        args.includes('ALV_E2E_POOL_03')
      ) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        (args[1] === 'display' || args[2] === 'show-sfdx-auth-url') &&
        args.includes('ALV_E2E_POOL_03')
      ) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot03.scratch.my.salesforce.com',
            username: 'slot03@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot03-fresh-auth@scratch.example.com'
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      scratchAlias: 'ALV_E2E_POOL_03',
      created: true,
      strategy: 'pool',
      slotKey: 'slot-03',
      leaseToken: 'lease-stale'
    });
    expect(runSfJsonMock).toHaveBeenCalledWith(['org', 'logout', '--target-org', 'ALV_E2E_POOL_03', '--no-prompt']);
    expect(runSfJsonMock).toHaveBeenCalledWith(['alias', 'unset', 'ALV_E2E_POOL_03']);

    const finalizeCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')
    );
    expect(finalizeCall).toBeDefined();
    const finalizeBody = JSON.parse(textOf(finalizeCall?.[1]?.body || '{}'));
    expect(finalizeBody.created).toBe(true);
    expect(finalizeBody.scratchAuthUrl).toBe('force://PlatformCLI::slot03-fresh-auth@scratch.example.com');

    await scratch.cleanup();
  });

  test('recreates a pooled scratch org when reuse finalization fails after org auth succeeds', async () => {
    process.env.CI = 'true';
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    let finalizeAttempts = 0;

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-03',
          scratchAlias: 'ALV_E2E_POOL_03',
          leaseToken: 'lease-finalize-recreate',
          needsCreate: false,
          scratchUsername: 'slot03@example.com',
          scratchLoginUrl: 'https://slot03.scratch.my.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot03-auth@scratch.example.com',
          scratchOrgInfoId: '2SR000000000001AAA',
          activeScratchOrgId: '0SO000000000001AAA',
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        finalizeAttempts += 1;
        if (finalizeAttempts === 1) {
          return createJsonResponse({ message: 'Pool finalize transient failure' }, 500);
        }
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      if (url.includes('/sobjects/ScratchOrgInfo/2SR000000000001AAA')) {
        return createJsonResponse({ Id: '2SR000000000001AAA', Status: 'Active' });
      }
      if (decodeURIComponent(url).includes('FROM ScratchOrgInfo')) {
        return createJsonResponse({ done: true, records: [{ Id: '2SR000000000001AAA' }] });
      }
      if (url.includes('/services/data/v60.0/sobjects/ActiveScratchOrg/0SO000000000001AAA')) {
        return {
          ok: true,
          status: 204,
          text: async () => ''
        } as Response;
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('ALV_E2E_POOL_03')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'logout' && args.includes('ALV_E2E_POOL_03')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'alias' && args[1] === 'unset' && args.includes('ALV_E2E_POOL_03')) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        args[1] === 'create' &&
        args[2] === 'scratch' &&
        args.includes('--target-dev-hub') &&
        args.includes('devhub@example.com') &&
        args.includes('ALV_E2E_POOL_03')
      ) {
        return { status: 0, result: {} };
      }

      if (
        args[0] === 'org' &&
        (args[1] === 'display' || args[2] === 'show-sfdx-auth-url') &&
        args.includes('ALV_E2E_POOL_03')
      ) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot03.scratch.my.salesforce.com',
            username: 'slot03@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot03-fresh-auth@scratch.example.com'
          }
        };
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();

    expect(scratch).toMatchObject({
      scratchAlias: 'ALV_E2E_POOL_03',
      created: true,
      strategy: 'pool',
      slotKey: 'slot-03',
      leaseToken: 'lease-finalize-recreate'
    });
    expect(finalizeAttempts).toBe(2);
    expect(runSfJsonMock).toHaveBeenCalledWith(['org', 'logout', '--target-org', 'ALV_E2E_POOL_03', '--no-prompt']);
    expect(runSfJsonMock).toHaveBeenCalledWith(['alias', 'unset', 'ALV_E2E_POOL_03']);
    expect(runSfJsonMock).toHaveBeenCalledWith(
      expect.arrayContaining([
        'org',
        'create',
        'scratch',
        '--target-dev-hub',
        'devhub@example.com',
        '--alias',
        'ALV_E2E_POOL_03'
      ]),
      expect.any(Object)
    );

    const finalizeCalls = fetchSpy.mock.calls.filter(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')
    );
    expect(finalizeCalls).toHaveLength(2);
    const recreateFinalizeBody = JSON.parse(textOf(finalizeCalls[1]?.[1]?.body || '{}'));
    expect(recreateFinalizeBody.created).toBe(true);
    expect(recreateFinalizeBody.scratchAuthUrl).toBe('force://PlatformCLI::slot03-fresh-auth@scratch.example.com');

    await scratch.cleanup();
  });

  test('aborts pooled reuse when finalize loses the lease token', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-03',
          scratchAlias: 'ALV_E2E_POOL_03',
          leaseToken: 'lease-finalize-conflict',
          needsCreate: false,
          scratchUsername: 'slot03@example.com',
          scratchLoginUrl: 'https://slot03.scratch.my.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot03-auth@scratch.example.com',
          scratchOrgInfoId: '2SR000000000001AAA',
          activeScratchOrgId: '0SO000000000001AAA',
          scratchDurationDays: 30
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse(
          { message: 'Scratch-org pool slot slot-01 is no longer leased by this caller.' },
          409
        );
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse(
          { message: 'Scratch-org pool slot slot-01 is no longer leased by this caller.' },
          409
        );
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url') {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_03')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot03.scratch.my.salesforce.com',
            username: 'slot03@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot03-fresh-auth@scratch.example.com'
          }
        };
      }

      if (args[0] === 'org' && args[1] === 'create' && args[2] === 'scratch') {
        throw new Error('org create scratch should not run after finalize returns 409');
      }

      if (args[0] === 'org' && args[1] === 'logout') {
        throw new Error('logout should not run after finalize returns 409');
      }

      if (args[0] === 'alias' && args[1] === 'unset') {
        throw new Error('alias unset should not run after finalize returns 409');
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    await expect(ensureScratchOrg()).rejects.toThrow(/no longer leased by this caller/i);
    expect(runSfJsonMock).not.toHaveBeenCalledWith(
      expect.arrayContaining(['org', 'create', 'scratch']),
      expect.anything()
    );
  });

  test('releases the pool lease when the acquire response is missing scratchAlias', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-04',
          leaseToken: 'lease-incomplete',
          needsCreate: false
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    await expect(ensureScratchOrg()).rejects.toThrow('Scratch-org pool acquire response was missing scratchAlias.');

    const releaseCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/release')
    );
    expect(releaseCall).toBeDefined();
    const releaseBody = JSON.parse(textOf(releaseCall?.[1]?.body || '{}'));
    expect(releaseBody.slotKey).toBe('slot-04');
    expect(releaseBody.leaseToken).toBe('lease-incomplete');
    expect(releaseBody.success).toBe(false);
    expect(releaseBody.needsRecreate).toBe(true);
  });

  test('redacts sensitive pool REST response bodies from thrown errors', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse(
          {
            message: 'Pool REST failure',
            scratchAuthUrl: 'force://PlatformCLI::secret-slot-auth@scratch.example.com'
          },
          500
        );
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url' && args.includes('devhub@example.com')) {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const error = await ensureScratchOrg().catch(caught => caught as Error);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error('Expected scratch creation to fail');
    expect(error.message).toContain('response body redacted');
    expect(error.message).not.toContain('force://PlatformCLI::secret-slot-auth@scratch.example.com');
  });

  test('treats an empty heartbeat env var as unset and still renews pooled leases', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';
    process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS = '';
    const setIntervalSpy = jest.spyOn(global, 'setInterval').mockImplementation((handler, _timeout) => {
      return {
        hasRef: () => false,
        ref: () => undefined,
        refresh: () => undefined,
        unref: () => undefined,
        [Symbol.toPrimitive]: () => 1
      } as unknown as ReturnType<typeof setInterval>;
    });
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval').mockImplementation(() => undefined);

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-05',
          scratchAlias: 'ALV_E2E_POOL_05',
          leaseToken: 'lease-heartbeat',
          leaseExpiresAt: '2099-01-01T00:00:00.000Z',
          needsCreate: false,
          scratchUsername: 'slot05@example.com',
          scratchLoginUrl: 'https://test.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot05-auth@scratch.example.com'
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/heartbeat')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url') {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_05')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot05.scratch.my.salesforce.com',
            username: 'slot05@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot05-auth-updated@scratch.example.com'
          }
        };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    try {
      const scratch = await ensureScratchOrg();
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 60_000);

      await scratch.cleanup();
      expect(clearIntervalSpy).toHaveBeenCalled();
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      delete process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS;
    }
  });

  test('forwards explicit pooled run failure details during cleanup', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-06',
          scratchAlias: 'ALV_E2E_POOL_06',
          leaseToken: 'lease-failure',
          needsCreate: false,
          scratchUsername: 'slot06@example.com',
          scratchLoginUrl: 'https://test.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot06-auth@scratch.example.com'
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url') {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_06')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot06.scratch.my.salesforce.com',
            username: 'slot06@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot06-auth-updated@scratch.example.com'
          }
        };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();
    await scratch.cleanup({
      success: false,
      needsRecreate: true,
      lastRunResult: 'failed',
      errorMessage: 'Worker teardown observed a failing test.'
    });

    const releaseCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/release')
    );
    expect(releaseCall).toBeDefined();
    const releaseBody = JSON.parse(textOf(releaseCall?.[1]?.body || '{}'));
    expect(releaseBody.success).toBe(false);
    expect(releaseBody.needsRecreate).toBe(true);
    expect(releaseBody.lastRunResult).toBe('failed');
    expect(releaseBody.errorMessage).toContain('failing test');
  });

  test('marks pooled leases for recreation when cleanup cannot read a refreshed scratch auth url', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';

    let simulateCleanupAuthUrlMissing = false;

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-06b',
          scratchAlias: 'ALV_E2E_POOL_06B',
          leaseToken: 'lease-missing-auth-url',
          needsCreate: false,
          scratchUsername: 'slot06b@example.com',
          scratchLoginUrl: 'https://test.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot06b-auth@scratch.example.com'
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url') {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_06B')) {
        if (!simulateCleanupAuthUrlMissing) {
          return {
            status: 0,
            result: {
              status: 'Active',
              expirationDate: '2099-03-07',
              accessToken: 'scratch-token',
              instanceUrl: 'https://slot06b.scratch.my.salesforce.com',
              username: 'slot06b@example.com',
              sfdxAuthUrl: 'force://PlatformCLI::slot06b-auth-updated@scratch.example.com'
            }
          };
        }

        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot06b.scratch.my.salesforce.com',
            username: 'slot06b@example.com'
          }
        };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    const scratch = await ensureScratchOrg();
    simulateCleanupAuthUrlMissing = true;
    await scratch.cleanup();

    const releaseCall = fetchSpy.mock.calls.find(([input]) =>
      fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/release')
    );
    expect(releaseCall).toBeDefined();
    const releaseBody = JSON.parse(textOf(releaseCall?.[1]?.body || '{}'));
    expect(releaseBody.success).toBe(true);
    expect(releaseBody.needsRecreate).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(releaseBody, 'scratchAuthUrl')).toBe(false);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining("scratch org 'ALV_E2E_POOL_06B' did not expose an sfdxAuthUrl")
    );
  });

  test('marks pooled leases for recreation after heartbeat failures exceed the TTL', async () => {
    process.env.SF_SCRATCH_STRATEGY = 'pool';
    process.env.SF_SCRATCH_POOL_NAME = 'alv-e2e';
    process.env.SF_SCRATCH_POOL_LEASE_TTL_SECONDS = '60';
    process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS = '15';

    let heartbeatTick: (() => void) | undefined;
    let nowValue = 0;
    const setIntervalSpy = jest.spyOn(global, 'setInterval').mockImplementation((handler, _timeout) => {
      heartbeatTick = handler as () => void;
      return {
        hasRef: () => false,
        ref: () => undefined,
        refresh: () => undefined,
        unref: () => undefined,
        [Symbol.toPrimitive]: () => 1
      } as unknown as ReturnType<typeof setInterval>;
    });
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval').mockImplementation(() => undefined);
    const dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => nowValue);

    fetchSpy.mockImplementation(async input => {
      const url = fetchUrl(input);
      if (isPoolConfigQuery(url)) {
        return createPoolConfigResponse();
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/acquire')) {
        return createJsonResponse({
          ok: true,
          poolKey: 'alv-e2e',
          slotKey: 'slot-07',
          scratchAlias: 'ALV_E2E_POOL_07',
          leaseToken: 'lease-heartbeat-lost',
          leaseExpiresAt: '2099-01-01T00:00:00.000Z',
          needsCreate: false,
          scratchUsername: 'slot07@example.com',
          scratchLoginUrl: 'https://test.salesforce.com',
          scratchAuthUrl: 'force://PlatformCLI::slot07-auth@scratch.example.com'
        });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/finalize')) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/heartbeat')) {
        return createJsonResponse({ message: 'Lease heartbeat rejected' }, 500);
      }
      if (url.endsWith('/services/apexrest/alv/scratch-pool/v1/release')) {
        return createJsonResponse({ ok: true });
      }
      throw new Error(`Unexpected fetch url: ${url}`);
    });

    mockScratchSf(async args => {
      if (args[0] === 'org' && args[1] === 'login' && args[2] === 'sfdx-url') {
        return { status: 0, result: {} };
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('devhub@example.com')) {
        return createDevHubDisplayResult();
      }

      if (args[0] === 'org' && args[1] === 'display' && args.includes('ALV_E2E_POOL_07')) {
        return {
          status: 0,
          result: {
            status: 'Active',
            expirationDate: '2099-03-07',
            accessToken: 'scratch-token',
            instanceUrl: 'https://slot07.scratch.my.salesforce.com',
            username: 'slot07@example.com',
            sfdxAuthUrl: 'force://PlatformCLI::slot07-auth-updated@scratch.example.com'
          }
        };
      }
      throw new Error(`Unexpected sf command: ${args.join(' ')}`);
    });

    try {
      const scratch = await ensureScratchOrg();
      expect(heartbeatTick).toBeDefined();

      nowValue = 0;
      heartbeatTick?.();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(() => scratch.assertLeaseHealthy?.()).not.toThrow();

      nowValue = 61_000;
      heartbeatTick?.();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(() => scratch.assertLeaseHealthy?.()).toThrow(/lease for slot 'slot-07' was lost/i);

      await scratch.cleanup();
      const releaseCall = fetchSpy.mock.calls.find(([input]) =>
        fetchUrl(input).endsWith('/services/apexrest/alv/scratch-pool/v1/release')
      );
      expect(releaseCall).toBeDefined();
      const releaseBody = JSON.parse(textOf(releaseCall?.[1]?.body || '{}'));
      expect(releaseBody.success).toBe(false);
      expect(releaseBody.needsRecreate).toBe(true);
      expect(releaseBody.lastRunResult).toBe('lease-lost');
      expect(releaseBody.errorMessage).toContain('heartbeat failures exceeded');
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      dateNowSpy.mockRestore();
      delete process.env.SF_SCRATCH_POOL_LEASE_TTL_SECONDS;
      delete process.env.SF_SCRATCH_POOL_HEARTBEAT_SECONDS;
    }
  });
});
