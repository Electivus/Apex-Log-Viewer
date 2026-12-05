import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createPoolLease } from '../poolLease';
import { ensureScratchOrg } from '../scratchOrg';
import { runSfJson } from '../sfCli';
import { __resetToolingCachesForTests, __setToolingConnectionFactoryForTests } from '../tooling';
import { fetchUrl, textOf } from '../text';

jest.mock('../sfCli', () => ({ runSfJson: jest.fn() }));
const cli = jest.mocked(runSfJson);

// Each JWT session runs scripts/devhub-identity-credentials.js `secureDirectory`, which on Windows starts
// powershell.exe to set the key directory's ACL, and these tests also generate an RSA key. A test takes about
// 1 s on a Windows runner and has passed Jest's default 5 s on a loaded one, so they get 30 s.
jest.setTimeout(30_000);

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as Response;
}

// Salesforce answers a denied ActiveScratchOrg or ScratchOrgInfo delete with HTTP 400, not 403.
const deniedDelete = () => response([{ errorCode: 'INSUFFICIENT_ACCESS_OR_READONLY', message: 'private-token' }], 400);

function skipPoolAcquireWait(): void {
  let now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => {
    now += 60_000;
    setImmediate(callback);
    return { unref: () => {} } as NodeJS.Timeout;
  }) as typeof setTimeout);
}

function onlySlot(slot: object): () => Response {
  let taken = false;
  return () => {
    if (taken) return response([{ message: 'No scratch-org pool slot is available.' }], 409);
    taken = true;
    return response(slot);
  };
}

describe('JWT pool consumer through CLI and REST adapters', () => {
  const originalEnv = process.env;
  const homeField = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const authUrl = 'force://PlatformCLI::fixture-refresh@scratch.example.com';
  let keyFile: string;
  let imported: boolean;
  let tokenReads: string[];
  let tick: (() => void) | undefined;
  let requests: Array<{ operation: string; body: any }>;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      CI: 'true',
      SF_DEVHUB_CLIENT_ID: 'fixture-eca',
      SF_DEVHUB_USERNAME: 'operator@example.com',
      SF_DEVHUB_LOGIN_URL: 'https://login.salesforce.com',
      SF_DEVHUB_PRIVATE_KEY: generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' }
      }).privateKey,
      SF_SCRATCH_STRATEGY: 'pool',
      SF_SCRATCH_POOL_NAME: 'isolated',
      SF_SCRATCH_POOL_HEARTBEAT_SECONDS: '15'
    };
    delete process.env.SF_DEVHUB_PRIVATE_KEY_FILE;
    keyFile = '';
    imported = false;
    tokenReads = [];
    requests = [];
    tick = undefined;
    __resetToolingCachesForTests();
    __setToolingConnectionFactoryForTests(
      () =>
        ({
          request: jest.fn(),
          tooling: { query: async () => ({ records: [{ Id: 'debug-level' }] }) }
        }) as any
    );
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(globalThis, 'setInterval').mockImplementation(handler => {
      tick = handler as () => void;
      return { unref: () => {} } as NodeJS.Timeout;
    });
    jest.spyOn(globalThis, 'clearInterval').mockImplementation(() => {});
    cli.mockReset();
    cli.mockImplementation(async (args, options) => {
      const command = args.slice(0, 3).join(' ');
      const target = args[args.indexOf('--target-org') + 1];
      if (command === 'org login jwt') {
        keyFile = args[args.indexOf('--jwt-key-file') + 1]!;
        expect(existsSync(keyFile)).toBe(true);
        return { status: 0, result: { username: 'operator@example.com' } };
      }
      if (command === 'org login sfdx-url') {
        expect(readFileSync(args[args.indexOf('--sfdx-url-file') + 1]!, 'utf8') === authUrl).toBe(true);
        imported = true;
        return { status: 0, result: { username: 'scratch@example.com' } };
      }
      if (target === 'operator@example.com') {
        expect(existsSync(keyFile)).toBe(true);
        expect(options?.env?.[homeField]).toBe(path.dirname(keyFile));
      }
      if (args[1] === 'display')
        return {
          status: 0,
          result: {
            username: target === 'operator@example.com' ? target : 'scratch@example.com',
            instanceUrl:
              target === 'operator@example.com' ? 'https://devhub.example.com' : 'https://scratch.example.com',
            accessToken: 'fixture-access-token',
            status: 'Active'
          }
        };
      if (command === 'org auth show-access-token') {
        if (target === 'operator@example.com') tokenReads.push(options!.env![homeField]!);
        return { status: 0, result: { accessToken: `fixture-access-token-${tokenReads.length}` } };
      }
      if (command === 'org auth show-sfdx-auth-url') return { status: 0, result: { sfdxAuthUrl: authUrl } };
      throw new Error('Unexpected CLI operation');
    });
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      expect(existsSync(keyFile)).toBe(true);
      const url = fetchUrl(input);
      const operation = url.split('/').pop()!;
      const body = options?.body ? JSON.parse(textOf(options.body)) : undefined;
      requests.push({ operation, body });
      if (url.includes('/query/')) return response({ records: [{ SeedVersion__c: 'seed-v1' }] });
      if (operation === 'acquire')
        return response({
          ok: true,
          poolKey: 'isolated',
          slotKey: 'slot-01',
          scratchAlias: 'ISOLATED_01',
          leaseToken: 'fixture-lease',
          needsCreate: false,
          scratchAuthUrl: authUrl
        });
      return response({ ok: true });
    });
  });

  afterEach(() => {
    if (keyFile && existsSync(keyFile)) {
      const directory = path.resolve(path.dirname(keyFile));
      expect(path.dirname(directory)).toBe(path.resolve(tmpdir()));
      expect(path.basename(directory).startsWith('alv-devhub-jwt-')).toBe(true);
      rmSync(directory, { recursive: true, force: true });
    }
    process.env = originalEnv;
    __resetToolingCachesForTests();
    jest.restoreAllMocks();
  });

  test.each(['stored', 'fallback', 'stale-stored'])(
    'recreates a pool slot from %s Deleted signup without another DELETE',
    async source => {
      const request = fetchSpy.getMockImplementation()!;
      fetchSpy.mockImplementation(async (input, options) => {
        const url = fetchUrl(input);
        if (url.includes('/sobjects/ScratchOrgInfo/stale-info')) return response([{ errorCode: 'NOT_FOUND' }], 404);
        if (options?.method === 'DELETE') throw new Error('Historical signup must not be deleted again');
        if (url.includes('/sobjects/ScratchOrgInfo/old-info')) return response({ Id: 'old-info', Status: 'Deleted' });
        if (decodeURIComponent(url).includes('FROM ScratchOrgInfo'))
          return response({ done: true, records: [{ Id: 'old-info' }] });
        if (decodeURIComponent(url).includes('FROM ActiveScratchOrg')) return response({ done: true, records: [] });
        if (url.endsWith('/acquire'))
          return response({
            ok: true,
            poolKey: 'isolated',
            slotKey: 'slot-01',
            scratchAlias: 'ISOLATED_01',
            leaseToken: 'fixture-lease',
            needsCreate: true,
            scratchOrgInfoId: source === 'stored' ? 'old-info' : source === 'stale-stored' ? 'stale-info' : undefined
          });
        return request(input, options);
      });
      const command = cli.getMockImplementation()!;
      cli.mockImplementation(async (args, options) => {
        if (args[1] === 'logout' || args[0] === 'alias' || args.slice(0, 3).join(' ') === 'org create scratch') {
          return { status: 0, result: {} };
        }
        return command(args, options);
      });
      const scratch = await ensureScratchOrg();
      expect(scratch.created).toBe(true);
      await scratch.cleanup();
      expect(requests.find(item => item.operation === 'finalize')?.body.created).toBe(true);
    }
  );

  test.each(['allowed', 'denied'])(
    'reconciles a newer active signup after stored Deleted history: %s',
    async permission => {
      const request = fetchSpy.getMockImplementation()!;
      const deletions: string[] = [];
      const acquire = onlySlot({
        ok: true,
        poolKey: 'isolated',
        slotKey: 'slot-01',
        scratchAlias: 'ISOLATED_01',
        leaseToken: 'fixture-lease',
        needsCreate: true,
        scratchOrgInfoId: 'old-info',
        scratchAuthUrl: authUrl
      });
      fetchSpy.mockImplementation(async (input, options) => {
        const url = fetchUrl(input);
        const decoded = decodeURIComponent(url);
        if (url.endsWith('/acquire')) return acquire();
        if (options?.method === 'DELETE') {
          deletions.push(url.split('/').pop()!);
          return permission === 'denied' ? response([{ errorCode: 'INSUFFICIENT_ACCESS' }], 403) : response({});
        }
        if (url.includes('/sobjects/ScratchOrgInfo/old-info')) return response({ Id: 'old-info', Status: 'Deleted' });
        if (url.includes('/sobjects/ScratchOrgInfo/new-info')) return response({ Id: 'new-info', Status: 'Active' });
        if (decoded.includes('FROM ScratchOrgInfo')) return response({ done: true, records: [{ Id: 'new-info' }] });
        if (decoded.includes('FROM ActiveScratchOrg'))
          return response({
            done: true,
            records: decoded.includes("'new-info'") ? [{ Id: 'new-active' }] : []
          });
        return request(input, options);
      });
      const command = cli.getMockImplementation()!;
      cli.mockImplementation(async (args, options) => {
        if (args[1] === 'logout' || args[0] === 'alias' || args.slice(0, 3).join(' ') === 'org create scratch') {
          return { status: 0, result: {} };
        }
        return command(args, options);
      });
      if (permission === 'denied') {
        skipPoolAcquireWait();
        await expect(ensureScratchOrg()).rejects.toThrow(/existing owner|administrator/);
        expect(cli.mock.calls.some(([args]) => ['logout', 'create'].includes(args[1]!))).toBe(false);
        expect(requests.find(item => item.operation === 'release')?.body).toMatchObject({
          success: false,
          scratchAuthUrl: authUrl
        });
      } else {
        const scratch = await ensureScratchOrg();
        await scratch.cleanup();
        expect(requests.find(item => item.operation === 'finalize')?.body.created).toBe(true);
      }
      expect(deletions).toEqual(['new-active']);
    }
  );

  describe('a slot whose scratch org belongs to another identity', () => {
    const foreignSlot = {
      ok: true,
      poolKey: 'isolated',
      slotKey: 'slot-01',
      scratchAlias: 'ISOLATED_01',
      leaseToken: 'foreign-lease',
      needsCreate: true,
      scratchOrgInfoId: 'foreign-info',
      scratchAuthUrl: authUrl
    };
    const usableSlot = {
      ok: true,
      poolKey: 'isolated',
      slotKey: 'slot-02',
      scratchAlias: 'ISOLATED_02',
      leaseToken: 'usable-lease',
      needsCreate: false,
      scratchAuthUrl: authUrl
    };

    function mockPoolSlots(slots: object[]): string[] {
      const events: string[] = [];
      const request = fetchSpy.getMockImplementation()!;
      fetchSpy.mockImplementation(async (input, options) => {
        const url = fetchUrl(input);
        if (url.endsWith('/acquire')) {
          events.push('acquire');
          const slot = slots.shift();
          return slot ? response(slot) : response([{ message: 'No scratch-org pool slot is available.' }], 409);
        }
        if (options?.method === 'DELETE') return deniedDelete();
        if (url.includes('/sobjects/ScratchOrgInfo/foreign-info')) {
          return response({ Id: 'foreign-info', Status: 'Active' });
        }
        if (url.endsWith('/release')) events.push(`release:${JSON.parse(textOf(options?.body)).slotKey}`);
        return request(input, options);
      });
      return events;
    }

    const releaseOf = (slotKey: string) =>
      requests.find(item => item.operation === 'release' && item.body.slotKey === slotKey)?.body;

    test.each([
      ['ActiveScratchOrg', { ...foreignSlot, activeScratchOrgId: 'foreign-active' }],
      ['ScratchOrgInfo', foreignSlot]
    ])('a denied %s delete moves the job to the next slot', async (_sobject, slot) => {
      const events = mockPoolSlots([slot, usableSlot]);

      const poolLease = createPoolLease(ensureScratchOrg);
      await expect(poolLease.acquire()).resolves.toBe('ISOLATED_02');
      await poolLease.finishTest({ title: 'job', status: 'passed', expectedStatus: 'passed' });
      await poolLease.release();

      expect(events).toEqual(['acquire', 'acquire', 'release:slot-01', 'release:slot-02']);
      expect(cli.mock.calls.some(([args]) => args.slice(0, 3).join(' ') === 'org create scratch')).toBe(false);
      expect(releaseOf('slot-01')).toMatchObject({
        leaseToken: 'foreign-lease',
        success: false,
        needsRecreate: false,
        scratchAuthUrl: authUrl,
        errorMessage: expect.stringMatching(/INSUFFICIENT_ACCESS.*existing owner/)
      });
      expect(releaseOf('slot-02')).toMatchObject({ leaseToken: 'usable-lease', success: true, needsRecreate: false });
      expect(JSON.stringify(requests)).not.toContain('private-token');
    });

    test('names the denied slot when the pool has no other slot', async () => {
      skipPoolAcquireWait();
      mockPoolSlots([foreignSlot]);

      await expect(ensureScratchOrg()).rejects.toThrow(/Timed out waiting.*slot-01.*existing owner/);

      expect(releaseOf('slot-01')).toMatchObject({ success: false, needsRecreate: false, scratchAuthUrl: authUrl });
      expect(existsSync(keyFile)).toBe(false);
    });
  });

  test.each([
    'active',
    'contradictory',
    'missing-status',
    'wrong-id',
    'denied',
    'incomplete',
    'missing-records',
    'missing-done'
  ])('preserves the pool lease credential when historical deletion proof is %s', async scenario => {
    skipPoolAcquireWait();
    const request = fetchSpy.getMockImplementation()!;
    const acquire = onlySlot({
      ok: true,
      poolKey: 'isolated',
      slotKey: 'slot-01',
      scratchAlias: 'ISOLATED_01',
      leaseToken: 'fixture-lease',
      needsCreate: true,
      scratchOrgInfoId: 'old-info',
      scratchAuthUrl: authUrl
    });
    fetchSpy.mockImplementation(async (input, options) => {
      const url = fetchUrl(input);
      if (options?.method === 'DELETE' || (scenario === 'denied' && url.includes('/sobjects/ScratchOrgInfo/'))) {
        return response([{ errorCode: 'INSUFFICIENT_ACCESS' }], 403);
      }
      if (url.includes('/sobjects/ScratchOrgInfo/old-info'))
        return response({
          Id: scenario === 'wrong-id' ? 'different-info' : 'old-info',
          Status: scenario === 'missing-status' ? undefined : scenario === 'active' ? 'Active' : 'Deleted'
        });
      if (decodeURIComponent(url).includes('FROM ActiveScratchOrg'))
        return response({
          done: scenario === 'missing-done' ? undefined : scenario !== 'incomplete',
          records: scenario === 'missing-records' ? undefined : scenario === 'contradictory' ? [{ Id: 'live-id' }] : []
        });
      if (url.endsWith('/acquire')) return acquire();
      return request(input, options);
    });
    await expect(ensureScratchOrg()).rejects.toThrow(/HTTP 403|incomplete ActiveScratchOrg/);
    expect(cli.mock.calls.some(([args]) => args.slice(0, 3).join(' ') === 'org create scratch')).toBe(false);
    expect(requests.find(item => item.operation === 'release')?.body).toMatchObject({
      success: false,
      leaseToken: 'fixture-lease',
      scratchAuthUrl: authUrl
    });
  });

  test.each([{}, { records: [] }, { done: false, records: [] }])(
    'rejects incomplete fallback scratch inventory: %j',
    async inventory => {
      const request = fetchSpy.getMockImplementation()!;
      fetchSpy.mockImplementation(async (input, options) => {
        const url = fetchUrl(input);
        if (decodeURIComponent(url).includes('FROM ScratchOrgInfo')) return response(inventory);
        if (url.endsWith('/acquire'))
          return response({
            ok: true,
            poolKey: 'isolated',
            slotKey: 'slot-01',
            scratchAlias: 'ISOLATED_01',
            leaseToken: 'fixture-lease',
            needsCreate: true
          });
        return request(input, options);
      });
      await expect(ensureScratchOrg()).rejects.toThrow(/incomplete Salesforce query/);
      expect(cli.mock.calls.some(([args]) => args.slice(0, 3).join(' ') === 'org create scratch')).toBe(false);
      expect(requests.find(item => item.operation === 'release')?.body.success).toBe(false);
    }
  );

  test.each(['acquire', 'finalize', 'heartbeat', 'release'])(
    'renews JWT from the originating home when %s rejects an expired token',
    async operation => {
      const request = fetchSpy.getMockImplementation()!;
      let expired = false;
      fetchSpy.mockImplementation(async (input, options) => {
        if (fetchUrl(input).endsWith(`/${operation}`) && !expired) {
          expired = true;
          return response([{ errorCode: 'INVALID_SESSION_ID', message: 'private token' }], 401);
        }
        return request(input, options);
      });
      const scratch = await ensureScratchOrg();
      try {
        expect(scratch.created).toBe(false);
        expect(imported).toBe(true);
        tick?.();
        await new Promise(resolve => setImmediate(resolve));
      } finally {
        await scratch.cleanup();
      }
      expect(requests.some(item => item.operation === 'heartbeat')).toBe(true);
      expect(tokenReads).toEqual([path.dirname(keyFile), path.dirname(keyFile)]);
      expect(requests.find(item => item.operation === 'release')?.body).toMatchObject({
        success: true,
        needsRecreate: false,
        leaseToken: 'fixture-lease',
        scratchAuthUrl: authUrl
      });
      expect(existsSync(keyFile)).toBe(false);
    }
  );

  test('cleanup drains an in-flight heartbeat renewal before releasing the lease and deleting JWT state', async () => {
    const request = fetchSpy.getMockImplementation()!;
    let unblock!: () => void;
    const pendingHeartbeat = new Promise<void>(resolve => {
      unblock = resolve;
    });
    let notifyStarted!: () => void;
    const started = new Promise<void>(resolve => {
      notifyStarted = resolve;
    });
    let rejectedOnce = false;
    fetchSpy.mockImplementation(async (input, options) => {
      if (fetchUrl(input).endsWith('/heartbeat') && !rejectedOnce) {
        rejectedOnce = true;
        notifyStarted();
        await pendingHeartbeat;
        return response([{ errorCode: 'INVALID_SESSION_ID' }], 401);
      }
      return request(input, options);
    });
    const scratch = await ensureScratchOrg();
    tick?.();
    await started;
    const cleanup = scratch.cleanup();
    try {
      await new Promise(resolve => setImmediate(resolve));
      expect(existsSync(keyFile)).toBe(true);
      expect(requests.some(item => item.operation === 'release')).toBe(false);
    } finally {
      unblock();
      await cleanup;
    }
    expect(tokenReads).toEqual([path.dirname(keyFile), path.dirname(keyFile)]);
    expect(requests.some(item => item.operation === 'release')).toBe(true);
    expect(existsSync(keyFile)).toBe(false);
  });

  test('ownership failure releases the lease without deleting caller auth or creating another scratch', async () => {
    skipPoolAcquireWait();
    const request = fetchSpy.getMockImplementation()!;
    const acquire = onlySlot({
      ok: true,
      poolKey: 'isolated',
      slotKey: 'slot-01',
      scratchAlias: 'ISOLATED_01',
      leaseToken: 'fixture-lease',
      needsCreate: true,
      activeScratchOrgId: 'previous-active',
      scratchOrgInfoId: 'previous-info',
      scratchAuthUrl: authUrl
    });
    fetchSpy.mockImplementation(async (input, options) => {
      if (fetchUrl(input).endsWith('/acquire')) return acquire();
      if (options?.method === 'DELETE')
        return response(
          [
            {
              errorCode: 'INSUFFICIENT_ACCESS_OR_READONLY',
              message: 'consumer-secret private-token'
            }
          ],
          403
        );
      return request(input, options);
    });
    await expect(ensureScratchOrg()).rejects.toThrow(/existing owner|administrator/);
    expect(cli.mock.calls.some(([args]) => ['logout', 'create'].includes(args[1]!))).toBe(false);
    const released = requests.find(item => item.operation === 'release')?.body;
    expect(released).toMatchObject({ success: false, needsRecreate: false, scratchAuthUrl: authUrl });
    expect(JSON.stringify(released)).not.toMatch(/consumer-secret|private-token/);
    expect(existsSync(keyFile)).toBe(false);
  });

  test('malformed scratch export cannot be finalized or released as a usable pool credential', async () => {
    const invoke = cli.getMockImplementation()!;
    cli.mockImplementation(async (args, options) =>
      args.includes('show-sfdx-auth-url')
        ? { status: 0, result: { sfdxAuthUrl: 'force://not-an-authorization-url' } }
        : invoke(args, options)
    );
    const scratch = await ensureScratchOrg();
    await scratch.cleanup();
    expect(requests.find(item => item.operation === 'finalize')?.body.scratchAuthUrl).toBe(authUrl);
    expect(requests.find(item => item.operation === 'release')?.body).toMatchObject({ needsRecreate: true });
    expect(JSON.stringify(requests)).not.toContain('not-an-authorization-url');
  });
});
