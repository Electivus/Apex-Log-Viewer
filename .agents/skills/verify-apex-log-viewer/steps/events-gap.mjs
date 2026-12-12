// Custom Logs event source, gap: stop a live capture, publish an event while nothing captures, start again and watch
// the strip say that events may be missing. Live capture never fetches the event published while stopped, so the
// step requires it to stay out of the store, and an event published after Start to close the gap. Run
// `events-capture` first, on the same object.
// args: { object?: 'ALV_Test_Replay__e' }
import {
  DEFAULT_OBJECT,
  eventsRoot,
  openEventsPanel,
  openGaps,
  publishEvents,
  readGaps,
  readStoredEvents
} from './lib/events.mjs';

const NOT_CAPTURING = 'may be missing (nothing was capturing, and live capture never fetches earlier events)';

export default async function ({ h, expect, session, args }) {
  const object = args.object ?? DEFAULT_OBJECT;
  await using panel = await openEventsPanel({ h, session, expect }, object);
  const { logs, strip } = panel;
  const root = await eventsRoot(session, object);
  const gaps = logs.getByRole('list', { name: 'Possible gaps in the stored events' });

  await panel.start();
  await publishEvents(session, { count: 1, object, transactionId: 'verify-gap' });
  await expect
    .poll(async () => (await openGaps(root)).length, { timeout: 90_000, message: 'no gap is left open' })
    .toBe(0);
  const gapsBefore = await readGaps(root);

  await panel.stop();
  const missed = await publishEvents(session, { count: 1, object, transactionId: 'verify-missed' });

  await panel.start();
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
  const tagged = runTag => stored.filter(event => String(event.payload.Transaction_Id__c).endsWith(`-${runTag}`));
  expect(tagged(missed.runTag), 'the event published while stopped is never fetched').toHaveLength(0);
  expect(tagged(closing.runTag)).toHaveLength(1);
  return { gapLines, stripText: await strip.innerText(), gapShot, missed: missed.runTag };
}
