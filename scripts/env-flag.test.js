const assert = require('node:assert/strict');
const test = require('node:test');

const { envFlag } = require('./env-flag');

test('1 and true turn a flag on, in any case and with spaces', () => {
  for (const value of ['1', 'true', ' TRUE ', ' 1 ']) {
    assert.equal(envFlag('FLAG', { FLAG: value }), true, value);
  }
});

test('a value that only contains an on word, or no value, leaves it off', () => {
  for (const value of ['10', 'xtrue', 'truex', '0', 'false', 'yes', 'on', '', undefined]) {
    assert.equal(envFlag('FLAG', { FLAG: value }), false, String(value));
  }
});

test('it reads process.env when no environment is passed', t => {
  t.after(() => delete process.env.ALV_ENV_FLAG_TEST);
  process.env.ALV_ENV_FLAG_TEST = 'true';
  assert.equal(envFlag('ALV_ENV_FLAG_TEST'), true);
});
