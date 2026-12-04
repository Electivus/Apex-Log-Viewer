const assert = require('node:assert/strict');
const test = require('node:test');

const loadCheck = () => import('./check-test-timing.mjs');
const kinds = bounds => bounds.map(({ line, kind }) => `${line} ${kind}`);

test('a fixed sleep before an assertion counts, a sleep that polls in a loop does not', async () => {
  const { timingBoundsIn } = await loadCheck();
  const text = [
    "test('handshake', async () => {",
    '  await new Promise(resolve => setTimeout(resolve, 30));',
    '  assert.equal(double.handshakes, 1);',
    '});',
    'async function until(condition) {',
    '  while (!condition()) await new Promise(resolve => setTimeout(resolve, 5));',
    '}',
    "test('page', async () => { await page.waitForTimeout(1_000); });"
  ].join('\n');

  assert.deepEqual(kinds(timingBoundsIn('x.test.ts', text)), ['2 fixed sleep', '8 fixed sleep']);
});

test('an assertion on elapsed wall time counts, directly or through a variable', async () => {
  const { timingBoundsIn } = await loadCheck();
  const text = [
    'const started = Date.now();',
    'expect(Date.now() - started).toBeLessThan(200);',
    'const elapsed = performance.now() - started;',
    'assert.ok(elapsed < 1000);',
    'assert.ok(Date.now() < deadline);'
  ].join('\n');

  assert.deepEqual(kinds(timingBoundsIn('x.test.ts', text)), ['2 elapsed-time assertion', '4 elapsed-time assertion']);
});

test('a file fails only above its baseline, and an exception counts once it expires', async () => {
  const { timingBoundsIn, compareWithBaseline } = await loadCheck();
  const text = [
    'await sleep(50);',
    '// timing-exception: proves nothing else arrives; expires 2027-01-31; approved-by calixto',
    'await sleep(50);'
  ].join('\n');
  const found = { 'a.test.ts': timingBoundsIn('a.test.ts', text) };

  assert.deepEqual(compareWithBaseline(found, { 'a.test.ts': 1 }, '2026-12-01').over, []);
  assert.deepEqual(
    compareWithBaseline(found, {}, '2026-12-01').over.map(({ file, count }) => [file, count]),
    [['a.test.ts', 1]]
  );
  assert.deepEqual(
    compareWithBaseline(found, { 'a.test.ts': 1 }, '2027-02-01').over.map(({ file, count }) => [file, count]),
    [['a.test.ts', 2]]
  );
});
