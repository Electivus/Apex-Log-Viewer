import { expect, type Locator, type Page } from '@playwright/test';

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * The body of the one VS Code webview document that contains an element with `testId`.
 *
 * Each webview is an iframe whose page holds the content in a nested `iframe#active-frame`. While VS Code loads new
 * content it keeps a hidden `#pending-frame` beside the active one and renames it to `#active-frame` only after
 * removing the old one, so anchoring on `#active-frame` never sees the same content twice. `page.frameLocator()`
 * without a selector searches every frame, so the lookup reaches that nested iframe from the workbench. Locators
 * chained from the returned body stay inside that document, so a selector that also matches in another open webview
 * does not collide, and they resolve again on every use, which survives VS Code replacing the content iframe.
 * If `testId` matches in two webviews at once, for example two Log Viewer tabs, Playwright fails the lookup.
 */
export function webviewWith(page: Page, testId: string): Locator {
  return page
    .frameLocator()
    .locator('iframe#active-frame')
    .contentFrame()
    .locator('body')
    .filter({ has: page.getByTestId(testId) });
}

/**
 * The body of the content document of the webview whose outer iframe is named `name`. VS Code names each webview's
 * outer iframe by the webview's id, so the locator keeps following that webview, and anchoring on `#active-frame`
 * makes it resolve again on every use: a content swap moves it to the new document, never to the hidden pending one.
 */
function webviewBody(page: Page, name: string): Locator {
  return page
    .locator(`iframe.webview[name=${JSON.stringify(name)}]`)
    .contentFrame()
    .locator('iframe#active-frame')
    .contentFrame()
    .locator('body');
}

/** The time source of `shownWebview`: `now()` in ms, and a sleep of `ms`. */
export type LookupClock = { now(): number; sleep(ms: number): Promise<void> };

/** The default clock of `shownWebview`: `Date.now` and this module's `sleep`. Exported for its test. */
export const systemClock: LookupClock = { now: () => Date.now(), sleep };

/**
 * The body of the first webview on screen whose content shows `selector`.
 *
 * Use it where two webviews can hold the same content at once, such as the Logs panel and its editor-area copy: there
 * `webviewWith` fails, because Playwright rejects a frame lookup that matches in more than one frame, even a hidden
 * one. VS Code keeps the webview of a hidden panel or a background tab alive with its outer iframe at
 * `visibility: hidden`, so this picks among the outer iframes that are not, and returns a locator bound to that
 * webview's identity. Unlike a `Frame`, the locator survives VS Code replacing the content iframe. It polls every
 * 250 ms. `timeoutMs` is the cutoff for starting a new poll, not for the call: the first poll always runs, and a poll
 * still running at the cutoff finishes and can return its webview after `timeoutMs`. After a poll that finds nothing,
 * the helper sleeps for 250 ms or for the time left before the cutoff, whichever is shorter (no time when the cutoff
 * has passed): it reads the clock to compute the delay, awaits the sleep (even when the delay is zero), then reads the
 * clock again to decide whether to poll or reject for timeout. Before the cutoff it polls again, at or after it it
 * rejects. So it never rejects before the cutoff, and how long after depends on when the sleep's timer fires. `clock`
 * replaces `Date.now` and the sleep, for tests.
 */
export async function shownWebview(
  page: Page,
  selector: string,
  timeoutMs = 120_000,
  clock: LookupClock = systemClock
): Promise<Locator> {
  const deadline = clock.now() + timeoutMs;
  do {
    const shownNames = await page
      .locator('iframe.webview')
      .evaluateAll(frames =>
        frames.filter(frame => getComputedStyle(frame).visibility !== 'hidden').map(frame => frame.getAttribute('name'))
      )
      .catch(() => []);
    for (const name of shownNames) {
      if (!name) {
        continue;
      }
      const body = webviewBody(page, name);
      if (
        await body
          .locator(selector)
          .first()
          .isVisible()
          .catch(() => false)
      ) {
        return body;
      }
    }
    await clock.sleep(Math.min(250, Math.max(0, deadline - clock.now())));
  } while (clock.now() < deadline);
  throw new Error(`No webview on screen showed ${selector} within ${timeoutMs} ms.`);
}

/**
 * Asserts that `webview` is present and holds no element matching `inner`, both in the same lookup. A bare
 * `toHaveCount(0)` on a locator inside a webview also passes when the webview content is gone. `inner` is a selector
 * or a locator built from the page, such as `page.getByRole('status')`.
 */
export async function expectWebviewWithout(
  webview: Locator,
  inner: string | Locator,
  options?: { timeout?: number }
): Promise<void> {
  const hasNot = typeof inner === 'string' ? webview.page().locator(inner) : inner;
  await expect(webview.filter({ hasNot })).toHaveCount(1, options);
}

/** How long a click waits to show up in the element's document before the helper takes it as lost. */
const CLICK_ARRIVAL_MS = 1_000;

type WatchedDocument = Document & { trustedClick: Promise<void> };

/**
 * Clicks `target`, an element inside a webview, and clicks again only when a listener in the element's document saw
 * no trusted click within `CLICK_ARRIVAL_MS`.
 *
 * VS Code webviews are out-of-process iframes, and Chromium routes a click to one of them by the hit-test data of the
 * last frame the workbench drew, not by the current DOM. Right after a webview appears or its layout changes, that
 * data can still leave the webview out, and the click lands in the workbench document, on the iframe element.
 * Playwright's `click()` resolves all the same: it checks only the events that reach the element's document, and it
 * takes no event as success.
 *
 * Before each click, a capture listener in the element's document waits for one trusted click. Once it sees one
 * within `CLICK_ARRIVAL_MS`, the helper does not click again. The helper holds the document, not the element, so a
 * click that removes or re-renders the element (Start turning into Stop) still reads its answer. When the document is
 * gone after the click, for example because the click made VS Code replace the content, the helper cannot tell and
 * does not click again. There is no `force`: Playwright's checks keep a click from counting when it lands on whatever
 * lies behind a disabled or covered element. `attempts` bounds the clicks; `timeout` goes to each lookup and click.
 */
export async function clickInWebview(
  target: Locator,
  options: { attempts?: number; timeout?: number } = {}
): Promise<void> {
  const { attempts = 3, timeout } = options;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const doc = await target.evaluateHandle(element => element.ownerDocument, undefined, { timeout });
    try {
      await doc.evaluate(watched => {
        (watched as WatchedDocument).trustedClick = new Promise(resolve => {
          const listener = (event: Event): void => {
            if (event.isTrusted) {
              watched.removeEventListener('click', listener, true);
              resolve();
            }
          };
          watched.addEventListener('click', listener, true);
        });
      });
      await target.click({ timeout });
      const arrival = await doc
        .evaluate(
          (watched, waitMs) =>
            Promise.race([
              (watched as WatchedDocument).trustedClick.then(() => 'received' as const),
              new Promise<'lost'>(resolve => setTimeout(() => resolve('lost'), waitMs))
            ]),
          CLICK_ARRIVAL_MS
        )
        .catch(() => 'document gone' as const);
      if (arrival !== 'lost') {
        return;
      }
    } finally {
      await doc.dispose().catch(() => undefined);
    }
  }
  throw new Error(`No click on ${String(target)} reached its webview document in ${attempts} attempts.`);
}
