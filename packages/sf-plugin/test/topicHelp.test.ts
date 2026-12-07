import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { Config, Help, settings } from '@oclif/core';

// Load the commands from src, as an installed plugin loads them from lib, so the help renders without a build.
settings.enableAutoTranspile = true;

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = await Config.load({ root: pluginRoot });

class CapturedHelp extends Help {
  readonly lines: string[] = [];

  protected override log(...args: string[]): void {
    this.lines.push(args.join(' '));
  }
}

async function renderHelp(argv: string[]): Promise<string> {
  const help = new CapturedHelp(config);
  await help.showHelp(argv);
  return help.lines.join('\n');
}

const flatten = (text: string) => text.replace(/\s+/g, ' ').trim();

// Copied before any help renders, because rendering rewrites each loaded command's id with the topic separator.
const visibleCommands = config.commands
  .filter(command => !command.hidden)
  .map(command => ({ id: command.id, summary: flatten(command.summary ?? '') }));
const subtopics = [
  ...new Set(
    visibleCommands.map(command => command.id.split(':').slice(0, -1).join(':')).filter(id => id.includes(':'))
  )
].sort();
const commandSummaries = new Set(visibleCommands.map(command => command.summary));

test('every subtopic of sf electivus has commands to describe', () => {
  assert.ok(subtopics.includes('electivus:log'), `subtopics found: ${subtopics.join(', ')}`);
});

for (const topic of subtopics) {
  test(`sf ${topic.replaceAll(':', ' ')} --help opens with a description of the whole topic`, async () => {
    const help = await renderHelp(topic.split(':'));
    const description = flatten(help.split(/\n\s*\n/, 1)[0] ?? '');

    assert.notEqual(description, '');
    assert.ok(!description.startsWith('USAGE'), `${topic} has no description:\n${help}`);
    assert.ok(!commandSummaries.has(description), `${topic} is described with one command's summary: ${description}`);
  });
}

test('sf electivus --help lists each topic without the summary of one of its commands', async () => {
  const help = flatten(await renderHelp(['electivus']));

  for (const command of visibleCommands.filter(entry => subtopics.some(topic => entry.id.startsWith(`${topic}:`)))) {
    assert.ok(!help.includes(command.summary), `${command.id} summary describes its topic:\n${help}`);
  }
});
