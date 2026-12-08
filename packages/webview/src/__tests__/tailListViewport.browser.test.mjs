/* global window, document, requestAnimationFrame, cancelAnimationFrame, ResizeObserver -- these callbacks run in the browser */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const media = process.env.TAIL_MEDIA_DIR ?? path.resolve('apps/vscode-extension/media');

/**
 * Runs `use` on the built Tail in Chrome: 1,000 lines, of which 430 to 454 wrap, shown at the end and then paused.
 * `scrollbar` gives the list a scrollbar with a thumb to hold, as a VS Code webview has. `args` go to Chrome.
 */
async function withPausedTail(use, { scrollbar = false, args = [] } = {}) {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    // Headless Chrome is started without scrollbars unless that default is dropped.
    ...(scrollbar ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}),
    args
  });
  try {
    const page = await browser.newPage({ viewport: { width: 700, height: 600 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const scrollbarStyle = scrollbar ? '::-webkit-scrollbar{width:16px}::-webkit-scrollbar-thumb{background:#888}' : '';
    await page.setContent(
      `<style>body{margin:0}${scrollbarStyle}</style><div id="root" style="display:flex;flex-direction:column;height:100vh"></div>`
    );
    await page.addStyleTag({ path: path.join(media, 'webview.css') });
    await page.evaluate(() => {
      window.acquireVsCodeApi = () => ({ getState: () => ({ autoScroll: true }), setState() {}, postMessage() {} });
    });
    await page.addScriptTag({ path: path.join(media, 'tail.js') });
    const follow = page.getByRole('switch', { name: 'Auto-scroll' });
    const list = page.getByRole('list');
    await follow.waitFor();
    await page.evaluate(() => {
      const send = data => window.dispatchEvent(new MessageEvent('message', { data }));
      send({ type: 'tailConfig', tailBufferSize: 1000 });
      send({
        type: 'tailData',
        streamId: 'viewport-test',
        firstSeq: 0,
        lines: Array.from({ length: 1000 }, (_, i) =>
          i >= 430 && i <= 454 ? `Line ${i} ${'wrapped words go here '.repeat(22)}` : `Line ${i} short`
        )
      });
    });
    await page.getByText('Line 999 short').waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('[role="list"]');
      return el && el.scrollTop === el.scrollHeight - el.clientHeight;
    });
    await follow.click();
    assert.equal(await follow.getAttribute('aria-checked'), 'false');

    await use({ page, list });

    assert.equal(await follow.getAttribute('aria-checked'), 'false');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

/**
 * Samples the list before each paint until `window.stopSampling()` returns the samples: the scroll offset, the height
 * of the viewport, and each rendered row as `[line, top, bottom]` within the viewport.
 */
const sampleBeforePaint = list =>
  list.evaluate(el => {
    // ResizeObserver runs after animation-frame callbacks and layout, before paint.
    // Resizing an invisible element lets it sample even when no Tail row changes size.
    const sensor = document.createElement('div');
    sensor.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;height:1px';
    document.body.append(sensor);
    const samples = [];
    let frame = 0;
    let width = 1;
    const tick = () => {
      width = 3 - width;
      sensor.style.width = `${width}px`;
      frame = requestAnimationFrame(tick);
    };
    const observer = new ResizeObserver(() => {
      const viewport = el.getBoundingClientRect();
      samples.push({
        top: el.scrollTop,
        height: viewport.height,
        rows: Array.from(el.querySelectorAll('[role="row"]'), row => {
          const rect = row.getBoundingClientRect();
          return [Number(row.getAttribute('data-line-seq')), rect.top - viewport.top, rect.bottom - viewport.top];
        })
      });
    });
    observer.observe(sensor);
    tick();
    window.stopSampling = () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      sensor.remove();
      return samples;
    };
  });

/**
 * Waits until the list is at rest: the scroll offset and every rendered row stay where they are for three frames in a
 * row, and the extra rows a fast scroll renders around the view have left again (at rest the list renders under 40).
 * A scroll, a row measured for the first time and the render that follows each show as a change.
 */
const comeToRest = list =>
  list.evaluate(async el => {
    const state = () =>
      JSON.stringify([
        el.scrollTop,
        Array.from(el.querySelectorAll('[role="row"]'), row => [
          row.getAttribute('data-line-seq'),
          row.getBoundingClientRect().top
        ])
      ]);
    let last = state();
    for (let still = 0; still < 3 || el.querySelectorAll('[role="row"]').length >= 40;) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const now = state();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });

/** Where `line` sits in the viewport: 0 at its top edge. Null while the line has no row. */
const topOf = (list, line) =>
  list.evaluate((el, seq) => {
    const row = el.querySelector(`[data-line-seq="${seq}"]`);
    return row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  }, line);

test('native End keeps rows in view while the paused Tail moves to the end', { timeout: 30_000 }, () =>
  withPausedTail(async ({ page, list }) => {
    await list.evaluate(el => {
      const height = Math.ceil(el.querySelector('[role="row"]').getBoundingClientRect().height);
      el.scrollTop = 450 * height;
    });
    await list.focus();
    await comeToRest(list);

    await sampleBeforePaint(list);
    const start = await list.evaluate(el => el.scrollTop);
    await page.keyboard.press('End');
    await page.getByText('Line 999 short').waitFor();
    await comeToRest(list);
    const end = await list.evaluate(el => ({ top: el.scrollTop, limit: el.scrollHeight - el.clientHeight }));
    const samples = await page.evaluate(() => window.stopSampling());

    assert.ok(end.top > start, 'End must move the native scroll offset');
    assert.equal(end.top, end.limit, 'End must reach the bottom');
    assert.ok(
      samples.some(sample => sample.top > start),
      'must sample during the scroll'
    );
    assert.ok(
      samples.every(sample => sample.rows.length < 100),
      'the row window must stay bounded'
    );
    assert.deepEqual(
      samples.filter(sample => !sample.rows.some(([, top, bottom]) => bottom > 0 && top < sample.height)),
      [],
      'no frame should be missing all rows'
    );
  })
);

/**
 * Puts `line`, which sits below the wrapped lines, at the top of the view without giving any wrapped line a row, so
 * that the List still counts them at one row's height. Returns where the line ended up, within a pixel of 0.
 */
async function bringToTopUnderUnmeasuredRows(list, line) {
  const heightBefore = await list.evaluate(el => el.scrollHeight);
  const wrappedRows = await list.evaluate(async (el, seq) => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const rendered = () =>
      Array.from(el.querySelectorAll('[role="row"]'), row => Number(row.getAttribute('data-line-seq')));
    const height = el.querySelector('[role="row"]').getBoundingClientRect().height;
    // Jump to below the line, far enough that the rows a fast scroll adds stay clear of the wrapped lines, and let
    // those rows leave again. Then come up one step per frame, too small for the list to add them back.
    el.scrollTop = (seq + 30) * height;
    while (!rendered().includes(seq + 30) || rendered().length >= 40) await frame();
    const seen = new Set();
    for (const target = seq * height; el.scrollTop > target;) {
      el.scrollTop = Math.max(target, el.scrollTop - 30);
      await frame();
      rendered().forEach(rowLine => seen.add(rowLine));
    }
    return [...seen].filter(rowLine => rowLine <= 454);
  }, line);
  await comeToRest(list);
  assert.deepEqual(wrappedRows, [], 'no wrapped line may have a row yet');
  assert.equal(await list.evaluate(el => el.scrollHeight), heightBefore, 'no wrapped line may be measured yet');
  return topOf(list, line);
}

test('a line in view moves with the wheel while wrapped rows above it are measured', { timeout: 30_000 }, () =>
  withPausedTail(async ({ page, list }) => {
    const LINE = 470;
    const NOTCH = 40;
    const NOTCHES = 10;
    const start = await bringToTopUnderUnmeasuredRows(list, LINE);
    assert.ok(Math.abs(start) < 1, `line ${LINE} must start at the top of the view, not ${start} px from it`);
    const heightBefore = await list.evaluate(el => el.scrollHeight);
    const viewport = await list.boundingBox();
    await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);

    await sampleBeforePaint(list);
    for (let notch = 1; notch <= NOTCHES; notch++) {
      const from = await list.evaluate(el => el.scrollTop);
      await page.mouse.wheel(0, -NOTCH);
      await page.waitForFunction(before => document.querySelector('[role="list"]').scrollTop !== before, from);
      await comeToRest(list);
    }
    const samples = await page.evaluate(() => window.stopSampling());

    assert.ok(
      (await list.evaluate(el => el.scrollHeight)) > heightBefore,
      'the notches must render and measure wrapped rows'
    );
    const tops = samples.map(sample => sample.rows.find(([line]) => line === LINE)?.[1] ?? null);
    const wrong = tops.flatMap((top, frame) => {
      const before = frame === 0 ? start : tops[frame - 1];
      const moved = top !== null && before !== null && top >= before - 0.5 && top <= before + NOTCH + 0.5;
      return moved ? [] : [{ frame, before, top }];
    });
    assert.deepEqual(
      wrong.slice(0, 3),
      [],
      'in every frame the line must be where the wheel put it: not gone, not moved back, not ahead of the wheel'
    );
    assert.ok(Math.abs(tops.at(-1) - start - NOTCHES * NOTCH) <= 1, `the line must end ${NOTCHES * NOTCH} px down`);
  })
);

// Chrome resamples a touch drag to the time of each frame, so in this fast drag a slow frame left the lines from 66 px
// short of the finger to 93 px past it. Without resampling they move exactly as far. With this flag Chrome ignores
// the --disable-features list Playwright passes; the page here needs none of those.
const NO_TOUCH_RESAMPLING = { args: ['--disable-features=ResamplingScrollEvents'] };

/**
 * A touch drag of `distance` px up the list: `start` runs before the test reads the list, `move` while it samples the
 * frames, `end` after. Where Chrome scrolls for a synthesized touch gesture, the drag is one. On macOS that gesture
 * sometimes caught a TailList that measured wrapped rows only after it drew them (before #1679); raw touch events never
 * did. Headless Linux Chromium does not scroll for that gesture (#1681), so there the finger moves with raw touch
 * events and stops before it lifts, which leaves no fling.
 */
function touchDrag(page, list, viewport, distance) {
  const x = viewport.x + viewport.width / 2;
  const y = viewport.y + 40;
  if (process.platform !== 'linux') {
    return {
      start: async () => {},
      move: async () => {
        const devtools = await page.context().newCDPSession(page);
        await devtools.send('Input.synthesizeScrollGesture', {
          x,
          y,
          yDistance: distance,
          speed: 2400,
          gestureSourceType: 'touch'
        });
      },
      end: async () => {}
    };
  }
  const STEP = 40;
  let devtools;
  const touch = (type, dy) =>
    devtools.send('Input.dispatchTouchEvent', { type, touchPoints: dy === undefined ? [] : [{ x, y: y + dy }] });
  return {
    // The lines follow the finger once it has moved past the touch slop, which the first move does.
    start: async () => {
      devtools = await page.context().newCDPSession(page);
      await touch('touchStart', 0);
      await touch('touchMove', STEP);
      await comeToRest(list);
    },
    move: async () => {
      for (let dy = 2 * STEP; dy <= STEP + distance; dy += STEP) {
        await touch('touchMove', dy);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      }
    },
    end: () => touch('touchEnd')
  };
}

test(
  'a touch drag moves the lines in view as far as the finger while wrapped rows are measured',
  { timeout: 30_000 },
  () =>
    withPausedTail(async ({ page, list }) => {
      const DISTANCE = 400;
      await bringToTopUnderUnmeasuredRows(list, 470);
      const drag = touchDrag(page, list, await list.boundingBox(), DISTANCE);
      await drag.start();
      const heightBefore = await list.evaluate(el => el.scrollHeight);

      await sampleBeforePaint(list);
      // Fast enough that the list widens the rows it renders and measures many wrapped rows in one frame.
      await drag.move();
      await comeToRest(list);
      const samples = await page.evaluate(() => window.stopSampling());
      await drag.end();

      assert.ok(
        (await list.evaluate(el => el.scrollHeight)) > heightBefore,
        'the drag must render and measure wrapped rows'
      );
      // How far the lines that two consecutive frames both show moved between them.
      const steps = samples.slice(1).map((sample, frame) => {
        const before = new Map(samples[frame].rows.map(([line, top]) => [line, top]));
        const moved = sample.rows.flatMap(([line, top]) => (before.has(line) ? [top - before.get(line)] : []));
        return { frame: frame + 1, shared: moved.length, least: Math.min(...moved), most: Math.max(...moved) };
      });
      assert.deepEqual(
        steps.filter(step => step.shared === 0 || step.most - step.least > 0.5 || step.least < -0.5).slice(0, 3),
        [],
        'every frame must show lines of the frame before, moved together the way the finger goes'
      );
      // A wrapped row measured above the view without the browser holding the lines in view moves them about 157 px.
      const total = steps.reduce((sum, step) => sum + step.most, 0);
      assert.ok(Math.abs(total - DISTANCE) <= 1, `the lines must move ${DISTANCE} px with the finger, not ${total}`);
    }, NO_TOUCH_RESAMPLING)
);

test('a dragged scrollbar thumb shows rows over the whole view in every frame', { timeout: 30_000 }, () =>
  withPausedTail(
    async ({ page, list }) => {
      // Halfway down the list the thumb's center is the track's center, whatever the thumb's length.
      const thumb = await list.evaluate(el => {
        el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2);
        const box = el.getBoundingClientRect();
        return {
          x: box.right - (el.offsetWidth - el.clientWidth) / 2,
          y: box.top + box.height / 2,
          top: el.scrollTop,
          height: el.clientHeight
        };
      });
      // A fast scroll makes the list render more rows around the view for a moment, which would hide the fault, so
      // each move starts from rest.
      await comeToRest(list);

      await sampleBeforePaint(list);
      await page.mouse.move(thumb.x, thumb.y);
      await page.mouse.down();
      // Each move takes the view most of the way past the rows the list has around it, down and then back up.
      for (const [move, pixels] of [6, 12, 18, 12, 6, 0].entries()) {
        const from = await list.evaluate(el => el.scrollTop);
        await page.mouse.move(thumb.x, thumb.y + pixels);
        // Chrome scrolls for the first move of a held thumb only when the next move comes.
        if (move > 0) {
          await page.waitForFunction(before => document.querySelector('[role="list"]').scrollTop !== before, from);
        }
        await comeToRest(list);
      }
      await page.mouse.up();
      const samples = await page.evaluate(() => window.stopSampling());

      assert.ok(
        Math.max(...samples.map(sample => sample.top)) - thumb.top > 2 * thumb.height,
        'the held thumb must drag the list'
      );
      // The tallest band of the view that no row covers, in each frame.
      const uncovered = samples.flatMap((sample, frame) => {
        let covered = 0;
        let band = 0;
        const inView = sample.rows.filter(([, top, bottom]) => bottom > 0 && top < sample.height);
        for (const [, top, bottom] of inView.sort((one, other) => one[1] - other[1])) {
          band = Math.max(band, top - covered);
          covered = Math.max(covered, bottom);
        }
        band = Math.max(band, sample.height - covered);
        return band >= 1 ? [{ frame, top: sample.top, band }] : [];
      });
      assert.deepEqual(uncovered.slice(0, 3), [], 'every frame must show rows over the whole view');
    },
    { scrollbar: true }
  )
);
