import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type TestInfo } from '@playwright/test';
import {
  CliProcess,
  DELIVERIES_PER_RUN,
  EVENTS_ORG_ALIAS,
  EVENT_OBJECTS,
  EVENT_SOURCE_ID,
  RESTRICTED_ALIAS,
  createEventsProject,
  deliveredBy,
  eventsOrgConfigured,
  eventsOrgUsername,
  holdClientsUntilRefused,
  probeSubscribe,
  publishEvents,
  readAllowance,
  readCheckpoint,
  readLease,
  readStoredEvents,
  runCli,
  settledAllowance,
  type Allowance,
  type CliOutcome,
  type EventsProject
} from '../../utils/eventsOrg';

/**
 * Platform event capture against the real `alv-events` scratch org (`node scripts/events-org.mjs ensure`).
 * It skips on a machine that does not have the org, so the pool-only CI is untouched.
 *
 * Every scenario owns a temporary project and so its own store, filters by a unique run tag, and spends at most
 * DELIVERIES_PER_RUN deliveries. The org's daily allocation is shared by every run, so the last hook compares what the
 * scenarios report against /limits once the counter has settled. Capture is live only, so no scenario ever receives
 * an event published before it subscribed.
 *
 * Not here: the budget outcome (it needs more live traffic than half of the remaining allocation) and the proxy path (pnpm run test:e2e:proxy-lab).
 */

const configured = eventsOrgConfigured();
const MIN_ALLOWANCE = 3_000;
const CAPTURE = ['custom-log', 'capture', '--source', EVENT_SOURCE_ID, '--target-org', EVENTS_ORG_ALIAS];

test.describe('Custom Logs platform event capture on the events org', () => {
  test.skip(!configured, 'The alv-events scratch org is not authenticated here: node scripts/events-org.mjs ensure.');
  test.describe.configure({ mode: 'serial' });

  const ledger: { start?: Allowance; delivered: number } = { delivered: 0 };
  const projects: EventsProject[] = [];
  /** Every command goes through here, so the ledger counts a run even when a later assertion fails. */
  const spent = (outcome: CliOutcome): CliOutcome => {
    ledger.delivered += deliveredBy(outcome);
    return outcome;
  };
  const run = async (args: string[], options: Parameters<typeof runCli>[1]): Promise<CliOutcome> =>
    spent(await runCli(args, options));
  const finish = async (process: CliProcess): Promise<CliOutcome> => spent(await process.finished());
  const projectFor = async (options: Parameters<typeof createEventsProject>[0]): Promise<EventsProject> => {
    const project = await createEventsProject(options);
    projects.push(project);
    return project;
  };

  /** Shared by the scenarios that start from the live-only scenario's store. */
  let resumed: { project: EventsProject; eventsRoot: string; tags: string[] } | undefined;

  test.beforeAll(async () => {
    ledger.start = await readAllowance();
    test.skip(
      ledger.start.remaining < MIN_ALLOWANCE,
      `Only ${ledger.start.remaining} of ${ledger.start.max} event deliveries are left today; the specs need ${MIN_ALLOWANCE}.`
    );
  });

  test.afterAll(async () => {
    await Promise.all(projects.map(project => project.cleanup()));
    if (!ledger.start || ledger.delivered === 0) return;
    const settled = await settledAllowance();
    const spent = ledger.start.remaining - settled.remaining;
    console.info(
      JSON.stringify({
        events: {
          startRemaining: ledger.start.remaining,
          settledRemaining: settled.remaining,
          spent,
          reported: ledger.delivered
        }
      })
    );
    // The org has no other subscriber, so /limits must show about what the runs reported and never more.
    expect(spent).toBeLessThanOrEqual(ledger.delivered + 25);
    expect(spent).toBeGreaterThanOrEqual(Math.floor(ledger.delivered * 0.9) - 25);
  });

  async function attach(testInfo: TestInfo, label: string, outcome: CliOutcome): Promise<void> {
    await testInfo.attach(`${label}.json`, {
      body: JSON.stringify(
        { exitCode: outcome.exitCode, durationMs: outcome.durationMs, stdout: outcome.stdout, stderr: outcome.stderr },
        null,
        2
      ),
      contentType: 'application/json'
    });
  }

  /** A drain that must finish: returns the `result` of its JSON envelope. */
  async function drain(testInfo: TestInfo, project: EventsProject, label: string, args: string[] = []) {
    const outcome = await run([...CAPTURE, '--json', ...args], { cwd: project.dir });
    await attach(testInfo, label, outcome);
    expect(outcome.exitCode, outcome.stderr || outcome.stdout).toBe(0);
    const result = outcome.json.result;
    expect(result.delivered, 'one capture stays within its delivery cap').toBeLessThanOrEqual(DELIVERIES_PER_RUN);
    return { result, durationMs: outcome.durationMs };
  }

  const tagged = (events: Awaited<ReturnType<typeof readStoredEvents>>, transactionId: string) =>
    events.filter(event => event.payload.Transaction_Id__c === transactionId);

  test('live only: a follow stores what it hears, events published while stopped are never fetched, and the time between is a notCapturing gap', async ({}, testInfo) => {
    const project = await projectFor({ object: EVENT_OBJECTS.log, gitInit: true });

    const live = /Live\. Receiving events published from now on; earlier events are never fetched\./;
    const follow = CliProcess.start([...CAPTURE, '--follow'], { cwd: project.dir });
    await follow.waitForStderr(live);
    const first = await publishEvents({ count: 50, transactionId: 'live' });
    await follow.waitForStdoutLines(new RegExp(`\\(${first.runTag}\\)$`), 50);
    follow.interrupt();
    const stopped = await finish(follow);
    await attach(testInfo, 'follow', stopped);
    expect(stopped.exitCode).toBe(0);
    const summary = stopped.stderr.match(/Delivered (\d+), stored (\d+)\. Store: (.+)/);
    expect(summary, stopped.stderr).not.toBeNull();
    expect([Number(summary![1]), Number(summary![2])]).toEqual([50, 50]);
    const eventsRoot = summary![3]!.trim();
    const newestBefore = (await readCheckpoint(eventsRoot)).lastEvent.createdDate;

    const missed = await publishEvents({ count: 30, transactionId: 'missed' });
    const again = CliProcess.start([...CAPTURE, '--follow'], { cwd: project.dir });
    await again.waitForStderr(live);
    const third = await publishEvents({ count: 20, transactionId: 'live' });
    await again.waitForStdoutLines(new RegExp(`\\(${third.runTag}\\)$`), 20);
    again.interrupt();
    const restarted = await finish(again);
    await attach(testInfo, 'follow-again', restarted);
    expect(restarted.exitCode).toBe(0);
    expect(restarted.stderr, 'the 30 published while stopped were never delivered').toMatch(
      /Delivered 20, stored 20\./
    );

    const events = await readStoredEvents(eventsRoot);
    expect(tagged(events, first.transactionId)).toHaveLength(50);
    expect(tagged(events, missed.transactionId), 'nothing published while stopped is fetched').toHaveLength(0);
    expect(tagged(events, third.transactionId)).toHaveLength(20);
    const ours = [...tagged(events, first.transactionId), ...tagged(events, third.transactionId)];
    expect(new Set(ours.map(event => event.uuid)).size, 'no duplicate in the store').toBe(70);
    const checkpoint = await readCheckpoint(eventsRoot);
    expect(checkpoint.cursor).toBe(
      events
        .map(event => event.replayId)
        .sort((a, b) => Number(a.split(':')[1]) - Number(b.split(':')[1]))
        .at(-1)
    );

    const listing = await run(
      ['custom-log', 'list', '--source', EVENT_SOURCE_ID, '--target-org', EVENTS_ORG_ALIAS, '--json'],
      { cwd: project.dir }
    );
    expect(listing.json.result.store.gaps, 'the second run names the time nothing captured').toEqual([
      expect.objectContaining({ reason: 'notCapturing', after: newestBefore, before: expect.any(String) })
    ]);

    resumed = { project, eventsRoot, tags: [first.runTag, third.runTag] };
  });

  test('a run without --follow listens for --max-time and ends timeLimit, with an open notCapturing gap', async ({}, testInfo) => {
    expect(resumed).toBeDefined();
    const { project } = resumed!;

    const quiet = await drain(testInfo, project, 'listen', ['--max-time', '20']);
    expect(quiet.result).toMatchObject({ outcome: 'timeLimit', delivered: 0, stored: 0 });
    expect(quiet.result.newGaps).toEqual([expect.objectContaining({ reason: 'notCapturing' })]);
    expect(quiet.result.newGaps[0].before, 'no event arrived, so the gap stays open').toBeUndefined();
    expect(quiet.durationMs, 'it listens the whole --max-time').toBeGreaterThan(18_000);
  });

  test('list and entry read the stored events with no org connection and no Salesforce home', async ({}, testInfo) => {
    expect(resumed, 'the resume scenario ran first').toBeDefined();
    const { project, tags } = resumed!;
    const home = await mkdtemp(path.join(tmpdir(), 'alv-no-sf-home-'));
    try {
      const offline = { cwd: project.dir, env: { HOME: home, USERPROFILE: home } };
      const args = ['custom-log', 'list', '--source', EVENT_SOURCE_ID, '--target-org', eventsOrgUsername(), '--json'];
      const list = await run([...args, '--limit', '200'], offline);
      await attach(testInfo, 'offline-list', list);
      expect(list.exitCode, list.stderr || list.stdout).toBe(0);
      const rows: { id: string; title: string; transactionId: string }[] = list.json.result.rows;
      const ours = rows.filter(row => tags.some(tag => row.transactionId.endsWith(`-${tag}`)));
      expect(ours).toHaveLength(70);
      expect(list.json.result.store).toMatchObject({ state: 'captured' });
      const ids = rows.map(row => row.id);
      expect([...ids].sort().reverse(), 'rows are newest first and ids compare in list order').toEqual(ids);
      const newestFirst = ours.slice(0, 20).map(row => Number(row.title.match(/entry (\d+) of 20/)?.[1]));
      expect(newestFirst, 'the 20 published last come first, in reverse publish order').toEqual(
        Array.from({ length: 20 }, (_, index) => 20 - index)
      );

      const entry = await run(
        [
          'custom-log',
          'entry',
          '--source',
          EVENT_SOURCE_ID,
          '--target-org',
          eventsOrgUsername(),
          '--entry-id',
          ours[0]!.id,
          '--json'
        ],
        offline
      );
      await attach(testInfo, 'offline-entry', entry);
      expect(entry.exitCode, entry.stderr || entry.stdout).toBe(0);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  test('the whole delivered event is stored, the store ignores itself, and the documented rg command finds an unmapped value', async ({}, testInfo) => {
    expect(resumed).toBeDefined();
    const { project, eventsRoot, tags } = resumed!;
    const needle = `${tags[0]}-request`;
    const events = await readStoredEvents(eventsRoot);
    const sample = events.find(event => event.payload.Request_Id__c === needle)!;
    expect(sample.payload, 'unmapped fields and the user id are kept').toMatchObject({
      Request_Id__c: needle,
      CreatedById: expect.any(String),
      Payload__c: expect.stringContaining(tags[0]!)
    });

    const rg = spawnSync('rg', ['--version'], { encoding: 'utf8' });
    test.skip(rg.status !== 0, 'ripgrep is not installed here');
    const plain = spawnSync('rg', ['-l', needle, eventsRoot], { encoding: 'utf8', cwd: project.dir });
    expect(plain.status, 'plain rg honors events/.gitignore and finds nothing').toBe(1);
    const documented = spawnSync('rg', ['--no-ignore', '-g', '*.ndjson', '-l', needle, eventsRoot], {
      encoding: 'utf8',
      cwd: project.dir
    });
    expect(documented.status, documented.stderr).toBe(0);
    expect(
      documented.stdout
        .trim()
        .split('\n')
        .every(file => file.endsWith('.ndjson'))
    ).toBe(true);

    const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
      encoding: 'utf8',
      cwd: project.dir
    });
    expect(status.status).toBe(0);
    expect(status.stdout.split('\n').filter(line => line.includes('/events/') || line.includes('apexlogs'))).toEqual(
      []
    );
    await testInfo.attach('git-status.txt', { body: status.stdout || '(clean)', contentType: 'text/plain' });
  });

  test('a user without Read on the event cannot capture, and core classifies the refusal Salesforce sends', async ({}, testInfo) => {
    const project = await projectFor({ object: EVENT_OBJECTS.log });
    const outcome = await run([...CAPTURE.slice(0, -1), RESTRICTED_ALIAS, '--max-time', '20', '--json'], {
      cwd: project.dir
    });
    await attach(testInfo, 'restricted-capture', outcome);
    expect(outcome.exitCode).toBe(1);
    expect(outcome.json).toMatchObject({ name: 'CUSTOM_LOG_SOURCE_UNAVAILABLE' });
    expect(outcome.json.message).toContain('objectNotReadable');

    // `capture` stops at the describe above, so the subscribe refusal is observed through core's own transport.
    const probe = await probeSubscribe(RESTRICTED_ALIAS, EVENT_OBJECTS.log);
    expect(probe).toMatchObject({ outcome: 'failure', failure: { kind: 'forbidden' } });
    expect(probe.failure?.message).toMatch(/^403:denied_by_security_policy:/);
  });

  test('two processes: a drain exits capturedElsewhere, a second --follow stands by and takes over when the holder dies', async ({}, testInfo) => {
    expect(resumed).toBeDefined();
    const { project, eventsRoot } = resumed!;

    const holder = CliProcess.start([...CAPTURE, '--follow'], { cwd: project.dir });
    await holder.waitForStderr(/Live\. Receiving events published from now on/);
    expect((await readLease(eventsRoot))?.pid).toBe(holder.pid);

    const refused = await run([...CAPTURE, '--max-time', '20', '--json'], { cwd: project.dir });
    await attach(testInfo, 'captured-elsewhere', refused);
    expect(refused.json.result).toMatchObject({ outcome: 'capturedElsewhere', delivered: 0, stored: 0 });
    expect(refused.durationMs, 'it returns at once instead of waiting out --max-time').toBeLessThan(15_000);

    const standby = CliProcess.start([...CAPTURE, '--follow'], { cwd: project.dir });
    const waiting = await standby.waitForStderr(/Standing by/);
    expect(waiting.text).toContain(`pid ${holder.pid}`);

    holder.kill();
    const killedAt = Date.now();
    const tookOver = await standby.waitForStderr(/Live\. Receiving events published from now on/);
    const takeoverMs = tookOver.atMs - killedAt;
    console.info(JSON.stringify({ takeoverMs }));
    await testInfo.attach('takeover.json', { body: JSON.stringify({ takeoverMs }), contentType: 'application/json' });
    expect(takeoverMs, 'the standing-by process reclaims a dead holder within a few polls').toBeLessThan(15_000);
    expect((await readLease(eventsRoot))?.pid).toBe(standby.pid);

    const published = await publishEvents({ count: 3, transactionId: 'takeover' });
    await standby.waitForStdoutLines(new RegExp(`\\(${published.runTag}\\)$`), 3);
    standby.interrupt();
    const done = await finish(standby);
    await attach(testInfo, 'takeover', done);
    expect(done.exitCode).toBe(0);
    expect(done.stderr).toMatch(/Delivered 3, stored 3\./);
  });

  test('the concurrent client limit Salesforce reports ends a capture with CUSTOM_LOG_CLIENT_LIMIT', async ({}, testInfo) => {
    const project = await projectFor({ object: EVENT_OBJECTS.log });
    const held = await holdClientsUntilRefused();
    try {
      expect(held.result.refusal?.failureReason).toBe('403::Organization concurrent user limit exceeded');
      const outcome = await run([...CAPTURE, '--max-time', '20', '--json'], {
        cwd: project.dir
      });
      await attach(testInfo, 'client-limit', outcome);
      expect(outcome.exitCode).toBe(1);
      expect(outcome.json).toMatchObject({ name: 'CUSTOM_LOG_CLIENT_LIMIT' });
      expect(outcome.json.message).toContain('concurrent user limit');
    } finally {
      await held.release();
    }
  });
});
