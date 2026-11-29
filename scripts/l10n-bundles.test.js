const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { baseFile, buildBundles, collectMessages, ptBrFile } = require('./gen-l10n.cjs');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const placeholders = text => (text.match(/\{\d+\}/g) || []).sort();

test('every runtime message has a pt-BR translation', () => {
  const { untranslated } = buildBundles();
  assert.deepEqual(
    untranslated.map(({ legacyKey, location }) => `${legacyKey} (${location})`),
    [],
    'add the missing entries to ptBrByLegacyKey in scripts/gen-l10n.cjs, or to sameInPtBr if the text is the same in pt-BR, then run pnpm run l10n:write'
  );
});

test('the committed l10n bundles match the localize calls', () => {
  const { baseBundle, ptBrBundle } = buildBundles(collectMessages(), readJson(ptBrFile));
  assert.deepEqual(readJson(baseFile), baseBundle, 'run pnpm run l10n:write and commit apps/vscode-extension/l10n');
  assert.deepEqual(readJson(ptBrFile), ptBrBundle, 'run pnpm run l10n:write and commit apps/vscode-extension/l10n');
});

test('pt-BR translations keep the placeholders of the English message', () => {
  for (const [message, translated] of Object.entries(readJson(ptBrFile))) {
    assert.deepEqual(placeholders(translated), placeholders(message), message);
  }
});

test('every text the extension manifest contributes is a %key% with English and pt-BR text', () => {
  const manifestDir = path.join(__dirname, '..', 'apps', 'vscode-extension');
  const manifest = readJson(path.join(manifestDir, 'package.json'));
  const english = readJson(path.join(manifestDir, 'package.nls.json'));
  const portuguese = readJson(path.join(manifestDir, 'package.nls.pt-br.json'));
  const userVisible = new Set([
    'title',
    'shortTitle',
    'description',
    'markdownDescription',
    'name',
    'label',
    'contextualTitle'
  ]);
  const problems = [];
  const visit = (value, at) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${at}[${index}]`));
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (userVisible.has(key) && typeof child === 'string') {
          const nlsKey = /^%(.+)%$/.exec(child)?.[1];
          if (!nlsKey) problems.push(`${at}.${key} is literal text: ${child}`);
          else if (!(nlsKey in english) || !(nlsKey in portuguese))
            problems.push(`${at}.${key}: ${nlsKey} is missing from package.nls.json or package.nls.pt-br.json`);
        } else {
          visit(child, `${at}.${key}`);
        }
      }
    }
  };
  visit(manifest.contributes, 'contributes');

  assert.deepEqual(
    problems,
    [],
    'use "%<key>%" and add the key to apps/vscode-extension/package.nls.json and package.nls.pt-br.json'
  );
});
