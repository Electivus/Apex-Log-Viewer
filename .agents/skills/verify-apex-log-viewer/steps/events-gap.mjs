#!/usr/bin/env node
import {
  DEFAULT_OBJECT,
  eventsRoot,
  openEventsPanel,
  openGaps,
  publishEvents,
  readGaps,
  readStoredEvents,
  waitForRunToEnd
} from './lib/events.mjs';

const NOT_CAPTURING = 'may be missing (nothing was capturing, and live capture never fetches earlier events)';

export default async function ({ h, expect, session, args }) {
  const object = args.object ?? DEFAULT_OBJECT;
  const { logs, strip } = await openEventsPanel({ h, session, expect }, object);
  const root = await eventsRoot(session, object);
  const gaps = logs.getByRole('list', { name: 'Possible gaps in the stored events' });

  await expect(strip).toHaveAttribute('data-state', /^(live|stopped)$/, { timeout: 120_000 });
  if ((await strip.getAttribute('data-state')) === 'stopped') {
    await h.clickInWebview(strip.getByRole('button', { name: /^Start( live capture)?$/ }));
  }
  await expect(strip).toHaveAttribute('data-state', 'live', { timeout: 120_000 });
  const tagged = (events, runTag) =>
    events.filter(event => String(event.payload.Transaction_Id__c).endsWith(`-${runTag}`));
  const first = await publishEvents(session, { count: 1, object, transactionId: 'verify-gap' });
  await expect
    .poll(async () => tagged(await readStoredEvents(root), first.runTag), { timeout: 90_000 })
    .toHaveLength(1);
  await expect
    .poll(async () => (await openGaps(root)).length, { timeout: 90_000, message: 'no gap is left open' })
    .toBe(0);
  const gapsBefore = await readGaps(root);

  await logs.getByRole('button', { name: 'Stop' }).click();
  await expect(strip).toHaveAttribute('data-state', 'stopped', { timeout: 60_000 });
  await waitForRunToEnd(root);
  const missed = await publishEvents(session, { count: 1, object, transactionId: 'verify-missed' });

  await logs.getByRole('button', { name: 'Start' }).click();
  await expect(strip).toHaveAttribute('data-state', 'live', { timeout: 120_000 });
  await expect
    .poll(
      async () => [...(await readGaps(root)).values()].filter(gap => !gapsBefore.has(gap.id)).map(gap => gap.reason),
      { timeout: 60_000, message: 'this Start wrote a gap of its own' }
    )
    .toEqual(['notCapturing']);
  await expect(gaps.locator('li'), 'the strip shows the new gap').toHaveCount(gapsBefore.size + 1, {
    timeout: 30_000
  });
  await expect(gaps).toContainText(NOT_CAPTURING);
  const gapLines = await gaps.locator('li').allInnerTexts();
  const gapShot = await h.shot('events-gap', logs);

  const closing = await publishEvents(session, { count: 1, object, transactionId: 'verify-gap' });
  await expect
    .poll(async () => (await openGaps(root)).length, { timeout: 90_000, message: 'the next stored event closes it' })
    .toBe(0);
  const stored = await readStoredEvents(root);
  expect(tagged(stored, missed.runTag), 'the event published while stopped is never fetched').toHaveLength(0);
  expect(tagged(stored, closing.runTag)).toHaveLength(1);
  return { gapLines, stripText: await strip.innerText(), gapShot, missed: missed.runTag };
}
