import { appendFileSync } from 'node:fs';

const { GH_TOKEN, GITHUB_API_URL, GITHUB_OUTPUT, GITHUB_REPOSITORY, PULL_REQUEST } = process.env;
const PULL_URL = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/pulls/${PULL_REQUEST}`;

// https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs
// GitHub does not say how it finds the trailer, so this matches it anywhere, folded over two lines too.
const MARKERS = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]|skip-checks\s*:\s*true/gi;

function stripUntilNoneLeft(text) {
  let previous;
  do {
    previous = text;
    text = text.replace(MARKERS, '');
  } while (text !== previous);
  return text;
}

async function request(method, payload) {
  const response = await fetch(PULL_URL, {
    method,
    headers: { Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': 'application/json' },
    body: payload && JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(`${method} ${PULL_URL} returned ${response.status}`);
  return response.json();
}

const pull = await request('GET');
const changes = {};
if (pull.user.login === 'dependabot[bot]') {
  for (const field of ['title', 'body']) {
    const text = pull[field] ?? '';
    const stripped = stripUntilNoneLeft(text);
    if (stripped !== text) changes[field] = stripped;
  }
}

const changed = Object.keys(changes);
if (changed.length > 0) await request('PATCH', changes);
console.log(`Skip markers removed from: ${changed.join(', ') || 'nothing'}`);
// Keep this last: the required job trusts only this output, so an empty or cut download cannot pass.
appendFileSync(GITHUB_OUTPUT, 'clean=true\n');
