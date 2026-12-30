const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { promisify } = require('node:util');
const yaml = require('yaml');

const SCRIPT = path.join(__dirname, 'strip-dependabot-skip-markers.mjs');
const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'dependency-review.yml');

function dependabotPull(fields) {
  return { user: { login: 'dependabot[bot]' }, title: 'build(deps): bump lib', body: 'Bumps lib.', ...fields };
}

async function patchesSentToFakeGitHub(pull, failingMethod) {
  const patches = [];
  const server = http.createServer(async (request, response) => {
    let payload = '';
    for await (const chunk of request.setEncoding('utf8')) payload += chunk;
    const found = request.url === '/repos/acme/app/pulls/7' && request.headers.authorization === 'Bearer t0ken';
    const status = request.method === failingMethod ? 403 : found ? 200 : 404;
    if (status === 200 && request.method === 'PATCH') {
      patches.push(JSON.parse(payload));
      Object.assign(pull, patches.at(-1));
    }
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(pull));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  try {
    await promisify(execFile)(process.execPath, [SCRIPT], {
      env: {
        ...process.env,
        GH_TOKEN: 't0ken',
        GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
        GITHUB_REPOSITORY: 'acme/app',
        PULL_REQUEST: '7'
      }
    });
  } finally {
    server.close();
  }
  return patches;
}

test('removes every marker from a Dependabot body, keeps every other byte, and then has nothing left to write', async () => {
  const pull = dependabotPull({
    body:
      'Versão 9.8.3 — notas  \r\n' +
      '<li>chore(release): 9.8.3 [skip ci]</li>\r\n' +
      '[CI Skip] a [No CI]  \r\n' +
      'b [Skip Actions][actions SKIP]\n' +
      'c [skip [no ci]ci] d\r\n' +
      '\r\n' +
      '\r\n' +
      'skip-checks:true\r\n' +
      'Skip-Checks \t: \tTrue\r\n'
  });
  const body =
    'Versão 9.8.3 — notas  \r\n' +
    '<li>chore(release): 9.8.3 </li>\r\n' +
    ' a   \r\n' +
    'b \n' +
    'c  d\r\n' +
    '\r\n' +
    '\r\n' +
    '\r\n' +
    '\r\n';

  assert.deepEqual(await patchesSentToFakeGitHub(pull), [{ body }]);
  assert.deepEqual(await patchesSentToFakeGitHub(pull), []);
});

test('removes a marker from a Dependabot title and leaves the body out of the write', async () => {
  const pull = dependabotPull({ title: 'build(deps): bump lib [skip ci] to 2' });
  assert.deepEqual(await patchesSentToFakeGitHub(pull), [{ title: 'build(deps): bump lib  to 2' }]);
});

for (const [name, pull] of [
  ['look-alikes', dependabotPull({ body: '[skip-ci] [ci] skip-checks: false' })],
  ['a null body', dependabotPull({ body: null })],
  ["a person's PR", dependabotPull({ user: { login: 'octocat' }, body: '[skip ci]' })]
]) {
  test(`writes nothing for ${name}`, async () => {
    assert.deepEqual(await patchesSentToFakeGitHub(pull), []);
  });
}

for (const method of ['GET', 'PATCH']) {
  test(`exits non-zero when GitHub refuses the ${method}`, async () => {
    await assert.rejects(patchesSentToFakeGitHub(dependabotPull({ body: '[skip ci]' }), method), { code: 1 });
  });
}

test('the workflow strips before the required review, and its only write token stays out of reach of actions', () => {
  const { on, permissions, jobs } = yaml.parse(fs.readFileSync(WORKFLOW, 'utf8'));
  const { 'strip-skip-markers': strip, 'dependency-review': review } = jobs;
  const writers = Object.entries({ workflow: { permissions }, ...jobs })
    .filter(([, scope]) => JSON.stringify(scope.permissions ?? {}).includes('write'))
    .map(([name]) => name);

  assert.deepEqual(on.pull_request.types, ['opened', 'synchronize', 'reopened', 'edited']);
  assert.deepEqual(writers, ['strip-skip-markers']);
  assert.deepEqual(strip.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.ok(strip.steps.every(step => !step.uses));
  assert.equal(review.needs, 'strip-skip-markers');
  assert.equal(review.if, 'always()');
  assert.equal(
    review.steps[0].if,
    "github.event.pull_request.user.login == 'dependabot[bot]' && needs.strip-skip-markers.result != 'success'"
  );
  assert.match(review.steps[0].run, /^exit 1$/m);
});
