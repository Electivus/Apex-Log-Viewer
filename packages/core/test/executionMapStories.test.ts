import assert from 'node:assert/strict';
import test from 'node:test';

import { readTransaction } from '../src/executionMap/index.ts';
import { OWN_LIMITS, SHARED_LIMITS, Story, type StoryStep } from './support/executionMapStory.ts';

/**
 * Flows, integration procedures and managed packages log no SOQL and no DML: all that shows is a counter that rose more than
 * the lines before it add up to. These tests write the log of every order of up to this many steps and compare who pays for
 * what no line states, and how much, with what the steps alone say.
 */
const LONGEST = 4;

function* ordersOf(steps: readonly StoryStep[], length: number): Generator<StoryStep[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const before of ordersOf(steps, length - 1)) {
    for (const step of steps) {
      yield [...before, step];
    }
  }
}

function checkStories(steps: readonly StoryStep[], ownLimits: boolean): number {
  let stories = 0;
  for (let length = 0; length <= LONGEST; length++) {
    for (const order of ordersOf(steps, length)) {
      const story = Story.of(order, ownLimits);
      if (!story) {
        continue;
      }
      stories++;
      const faults = story.faults(readTransaction(story.log));
      if (faults.length > 0) {
        assert.fail(`${JSON.stringify(order)}\n${faults.join('\n')}\n${story.log}`);
      }
    }
  }
  return stories;
}

test('what no line states is charged to what ran', () => {
  assert.equal(checkStories(SHARED_LIMITS, false), 68_403);
});

test('what no line states of a package with limits of its own is charged to what ran', () => {
  assert.equal(checkStories(OWN_LIMITS, true), 36_056);
});
