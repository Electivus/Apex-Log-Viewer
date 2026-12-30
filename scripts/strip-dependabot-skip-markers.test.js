const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const yaml = require('yaml');

const SCRIPT = fs.readFileSync(path.join(__dirname, 'strip-dependabot-skip-markers.mjs'), 'utf8');
const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'dependency-review.yml');
const { on, permissions, jobs } = yaml.parse(fs.readFileSync(WORKFLOW, 'utf8'));
const { strip_skip_markers: strip, 'dependency-review': review } = jobs;

const bashOnly = { skip: process.platform === 'win32' && 'runs Ubuntu workflow steps in bash' };

// Hands out the script only from the default branch, only raw, and only to the job's token.
const FAKE_GH = `#!/bin/bash
[[ "\${*: -1}" == repos/acme/app/contents/scripts/strip-dependabot-skip-markers.mjs && "$*" == *github.raw* &&
  "$*" != *ref=* && "$GH_TOKEN" == t0ken ]] && cat "$FAKE_SCRIPT"
`;

function dependabotPull(fields) {
  return { user: { login: 'dependabot[bot]' }, title: 'build(deps): bump lib', body: 'Bumps lib.', ...fields };
}

// The expressions of this workflow mean the same in JavaScript.
function evaluate(expression, contexts) {
  return runInNewContext(expression.replace(/^\$\{\{|\}\}$/g, ''), contexts);
}

function githubContext(pull) {
  return { token: 't0ken', event: { pull_request: { number: 7, user: pull.user } } };
}

function exitCodeOf(step, env) {
  return new Promise(resolve => {
    execFile('bash', ['--noprofile', '--norc', '-e', '-c', step.run], { env }, error => resolve(error?.code ?? 0));
  });
}

/** Runs the strip job's steps against a fake GitHub that serves and updates `pull`. */
async function runStripJob(pull, { refuse, script = SCRIPT } = {}) {
  const patches = [];
  const server = http.createServer(async (request, response) => {
    let payload = '';
    for await (const chunk of request.setEncoding('utf8')) payload += chunk;
    const accepted =
      request.method !== refuse &&
      request.url === '/repos/acme/app/pulls/7' &&
      request.headers.authorization === 'Bearer t0ken' &&
      (!payload || request.headers['content-type'] === 'application/json');
    if (accepted && request.method === 'PATCH') {
      patches.push(JSON.parse(payload));
      Object.assign(pull, patches.at(-1));
    }
    response.writeHead(accepted ? 200 : 403).end(JSON.stringify(pull));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-skip-markers-'));
  const files = { output: path.join(dir, 'output'), script: path.join(dir, 'served.mjs') };
  fs.writeFileSync(path.join(dir, 'gh'), FAKE_GH, { mode: 0o755 });
  fs.writeFileSync(files.output, '');
  fs.writeFileSync(files.script, script);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  try {
    for (const step of strip.steps) {
      const stepEnv = Object.entries(step.env).map(([name, value]) => [
        name,
        String(evaluate(value, { github: githubContext(pull) }))
      ]);
      const code = await exitCodeOf(step, {
        PATH: `${dir}${path.delimiter}${process.env.PATH}`,
        RUNNER_TEMP: dir,
        FAKE_SCRIPT: files.script,
        GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
        GITHUB_OUTPUT: files.output,
        GITHUB_REPOSITORY: 'acme/app',
        ...Object.fromEntries(stepEnv)
      });
      if (code !== 0) break;
    }
    const lines = fs.readFileSync(files.output, 'utf8').trim().split('\n');
    const steps = { strip: { outputs: Object.fromEntries(lines.map(line => line.split('='))) } };
    return { patches, outputs: { clean: evaluate(strip.outputs.clean, { steps }) } };
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
}

/** Follows the workflow for one event on `pull` and says what GitHub received and whether the required job failed. */
async function runWorkflow(pull, options) {
  const github = githubContext(pull);
  const { patches, outputs } = evaluate(strip.if, { github })
    ? await runStripJob(pull, options)
    : { patches: [], outputs: {} };
  const [gate] = review.steps;
  const gateRuns = evaluate(gate.if, { github, needs: { strip_skip_markers: { outputs } } });
  return { patches, blocked: gateRuns && (await exitCodeOf(gate, { PATH: process.env.PATH })) !== 0 };
}

test(
  'removes every marker from a body, keeps every other byte, and then has nothing left to write',
  bashOnly,
  async () => {
    const pull = dependabotPull({
      body:
        'Versão 9.8.3 — notas  \r\n' +
        '<li>chore(release): 9.8.3 [skip ci]</li>\r\n' +
        '[CI Skip] a [No CI]  \r\n' +
        'b [Skip Actions][actions SKIP]\n' +
        'c [skip [no ci]ci] d\r\n' +
        'set skip-checks: true here\r\n' +
        '\r\n' +
        '\r\n' +
        'skip-checks:true\r\n' +
        'Skip-Checks \t: \tTrue\r\n' +
        'skip-checks:\r\n' +
        '  true\r\n'
    });
    const body =
      'Versão 9.8.3 — notas  \r\n' +
      '<li>chore(release): 9.8.3 </li>\r\n' +
      ' a   \r\n' +
      'b \n' +
      'c  d\r\n' +
      'set  here\r\n' +
      '\r\n' +
      '\r\n' +
      '\r\n' +
      '\r\n' +
      '\r\n';

    assert.deepEqual(await runWorkflow(pull), { patches: [{ body }], blocked: false });
    assert.deepEqual(await runWorkflow(pull), { patches: [], blocked: false });
  }
);

test('removes a marker from a title and leaves the body out of the write', bashOnly, async () => {
  const pull = dependabotPull({ title: 'build(deps): bump lib [skip ci] to 2' });
  assert.deepEqual(await runWorkflow(pull), { patches: [{ title: 'build(deps): bump lib  to 2' }], blocked: false });
});

for (const [name, body] of [
  ['look-alikes', '[skip-ci] [ci] skip-checks: false'],
  ['a null body', null]
]) {
  test(`writes nothing for ${name}`, bashOnly, async () => {
    assert.deepEqual(await runWorkflow(dependabotPull({ body })), { patches: [], blocked: false });
  });
}

test("a person's PR keeps its markers, gets no write token and is not blocked", bashOnly, async () => {
  const pull = dependabotPull({ user: { login: 'octocat' }, body: '[skip ci]' });
  assert.equal(evaluate(strip.if, { github: githubContext(pull) }), false);
  assert.deepEqual(await runWorkflow(pull), { patches: [], blocked: false });
  assert.deepEqual((await runStripJob(pull)).patches, []);
});

for (const [name, options] of [
  ['GitHub refuses the read', { refuse: 'GET' }],
  ['GitHub refuses the write', { refuse: 'PATCH' }],
  ['the downloaded script is empty', { script: '' }],
  ['the downloaded script lacks its last line', { script: SCRIPT.trimEnd().replace(/\n.*$/, '') }]
]) {
  test(`blocks the merge when ${name}`, bashOnly, async () => {
    assert.equal((await runWorkflow(dependabotPull({ body: '[skip ci]' }), options)).blocked, true);
  });
}

test('the workflow reruns on edited text, never skips the required job and keeps the write token from actions', () => {
  const writers = Object.entries({ workflow: { permissions }, ...jobs })
    .filter(([, scope]) => JSON.stringify(scope.permissions ?? {}).includes('write'))
    .map(([name]) => name);

  assert.deepEqual(on.pull_request.types, ['opened', 'synchronize', 'reopened', 'edited']);
  assert.deepEqual(writers, ['strip_skip_markers']);
  assert.deepEqual(strip.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.ok(strip.steps.every(step => !step.uses));
  assert.equal(review.needs, 'strip_skip_markers');
  assert.equal(review.if, 'always()');
});
