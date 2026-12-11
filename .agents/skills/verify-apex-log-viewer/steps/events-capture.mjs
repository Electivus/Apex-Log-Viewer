// Custom Logs event source, live: open it, check that it subscribes nothing until Start live capture, publish events
// and watch the rows and the strip. Needs a session started on the events org: `start --target-org alv-events`.
// args: { object?: 'ALV_Test_Replay__e' | 'ALV_Test_Log__e', count?: 5 }
import path from 'node:path';
import { DEFAULT_OBJECT, eventsRoot, openEventsPanel, publishEvents } from './lib/events.mjs';

export default async function ({ h, expect, session, args }) {
  const object = args.object ?? DEFAULT_OBJECT;
  const count = args.count ?? 5;
  const { logs, strip } = await openEventsPanel({ h, session, expect }, object);

  await expect(strip).toHaveAttribute('data-state', 'stopped', { timeout: 120_000 });
  await expect(strip).toContainText('Not capturing.');
  await expect(strip).toContainText(
    /daily delivery allocation \(about [\d,]+ of [\d,]+ left\); this run stops after about [\d,]+ deliveries/
  );
  const notStartedText = await strip.innerText();
  const notStartedShot = await h.shot('events-not-started', logs);

  await logs.getByRole('button', { name: 'Start live capture' }).click();
  await expect(strip).toHaveAttribute('data-state', 'live', { timeout: 60_000 });
  const label = strip.getByText('Live', { exact: true });
  await expect(label).toHaveAttribute('title', /Earlier events are never fetched/);
  const tooltip = await label.getAttribute('title');

  const published = await publishEvents(session, { count, object });
  const rows = logs.locator('[data-row-id]').filter({ hasText: `(${published.runTag})` });
  await expect(rows).toHaveCount(count, { timeout: 90_000 });
  const entries = (await rows.allInnerTexts()).map(text => Number(text.match(/entry (\d+) of \d+/)?.[1]));
  expect(entries, 'newest first: the events published last are on top').toEqual(
    Array.from({ length: count }, (_, index) => count - index)
  );
  await expect(strip).toHaveAttribute('data-state', 'live');
  const liveShot = await h.shot('events-live', logs);

  const store = await eventsRoot(session, object);
  return {
    notStartedText,
    notStartedShot,
    runTag: published.runTag,
    entries,
    stripText: await strip.innerText(),
    tooltip,
    liveShot,
    store: path.basename(store)
  };
}
