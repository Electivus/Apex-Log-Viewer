import assert from 'node:assert/strict';
import test from 'node:test';

import type { CustomLogCaptureState } from '../src/customLogs/contracts.ts';
import {
  BUDGET_FALLBACK,
  CONFIRM_LAG_MS,
  RECONNECT_BACKOFF_MS,
  backoffMs,
  closesGap,
  coveredUntilMs,
  deliveryBudget,
  newestHeldEvent,
  nextState,
  proofOnAck,
  proofOnDown,
  startGap,
  type StateInput,
  type TipProof
} from '../src/customLogs/events/captureRules.ts';
import { parseEventUuid, type EventUuid } from '../src/customLogs/events/ids.ts';

const HOUR = 3_600_000;
const NOW = new Date('2026-10-30T12:00:00.000Z');
const ORG = '00D000000000001AAA';
const OTHER_ORG = '00D000000000002AAA';
const uuid = parseEventUuid('00000000-0000-4000-8000-000000000001') as EventUuid;
const LAST_EVENT = { createdDate: '2026-10-30T09:00:00.000Z', uuid };

const checkpoint = (overrides: { orgId?: string } = {}) => ({
  orgId: overrides.orgId ?? ORG,
  lastEvent: LAST_EVENT
});

type StartCase = [label: string, input: Parameters<typeof startGap>[0], expected: ReturnType<typeof startGap>];

const startCases: StartCase[] = [
  [
    'no checkpoint: the store starts with this subscription, so nothing is missing',
    { checkpoint: undefined, orgId: ORG },
    undefined
  ],
  [
    'a checkpoint of this org: whatever was published since it is missing, from its last event on',
    { checkpoint: checkpoint(), orgId: ORG },
    { reason: 'notCapturing', after: LAST_EVENT.createdDate }
  ],
  [
    'a checkpoint of another org: orgChanged, from its last event on',
    { checkpoint: checkpoint({ orgId: OTHER_ORG }), orgId: ORG },
    { reason: 'orgChanged', after: LAST_EVENT.createdDate }
  ]
];

for (const [label, input, expected] of startCases) {
  test(`startGap: ${label}`, () => {
    assert.deepEqual(startGap(input), expected);
  });
}

test('deliveryBudget: about half of what remains, the fallback when /limits is unknown, never negative', () => {
  assert.equal(deliveryBudget({ remaining: 8_412, max: 10_000 }), 4_206);
  assert.equal(deliveryBudget({ remaining: 25_001, max: 50_000 }), 12_500);
  assert.equal(deliveryBudget({ remaining: 1, max: 10_000 }), 0);
  assert.equal(deliveryBudget({ remaining: -5, max: 10_000 }), 0);
  assert.equal(deliveryBudget(undefined), BUDGET_FALLBACK);
});

test('backoffMs: grows with the attempt, repeats the last step, and treats 0 as the first attempt', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 100].map(backoffMs), [
    ...RECONNECT_BACKOFF_MS,
    RECONNECT_BACKOFF_MS[5],
    RECONNECT_BACKOFF_MS[5]
  ]);
  assert.equal(backoffMs(0), RECONNECT_BACKOFF_MS[0]);
});

const HOLDER = { surface: 'vscode', pid: 4_242, host: 'laptop', since: '2026-10-30T10:00:00.000Z' } as const;
const states = {
  connecting: { state: 'connecting' },
  standby: { state: 'standby', holder: HOLDER },
  live: { state: 'live' },
  reconnectingTransport: { state: 'reconnecting', attempt: 1, cause: 'transport' },
  reconnectingAuth: { state: 'reconnecting', attempt: 2, cause: 'auth' },
  stopped: { state: 'stopped', outcome: 'timeLimit' },
  failed: { state: 'failed', code: 'CUSTOM_LOG_CAPTURE_FAILED', message: 'x' }
} as const satisfies Record<string, CustomLogCaptureState>;

type StateCase = [from: keyof typeof states, input: StateInput, expected: CustomLogCaptureState | 'same'];

const stateCases: StateCase[] = [
  ['connecting', { type: 'subscribed' }, { state: 'live' }],
  ['connecting', { type: 'down' }, 'same'],
  ['connecting', { type: 'connecting' }, 'same'],
  ['standby', { type: 'connecting' }, { state: 'connecting' }],
  ['standby', { type: 'standby', holder: HOLDER }, 'same'],
  ['standby', { type: 'standby', holder: { ...HOLDER, pid: 1 } }, { state: 'standby', holder: { ...HOLDER, pid: 1 } }],
  ['connecting', { type: 'standby', holder: HOLDER }, { state: 'standby', holder: HOLDER }],
  ['live', { type: 'subscribed' }, 'same'],
  ['live', { type: 'down' }, { state: 'reconnecting', attempt: 1, cause: 'transport' }],
  ['reconnectingTransport', { type: 'down' }, 'same'],
  ['reconnectingTransport', { type: 'up' }, { state: 'live' }],
  ['reconnectingAuth', { type: 'up' }, 'same'],
  ['live', { type: 'up' }, 'same'],
  ['reconnectingTransport', { type: 'subscribed' }, { state: 'live' }],
  ['reconnectingAuth', { type: 'subscribed' }, { state: 'live' }],
  [
    'live',
    { type: 'reconnecting', attempt: 3, cause: 'overflow' },
    { state: 'reconnecting', attempt: 3, cause: 'overflow' }
  ],
  ['live', { type: 'stopped', outcome: 'aborted' }, { state: 'stopped', outcome: 'aborted' }],
  [
    'live',
    { type: 'failed', code: 'CUSTOM_LOG_DELIVERY_LIMIT', message: 'limit' },
    { state: 'failed', code: 'CUSTOM_LOG_DELIVERY_LIMIT', message: 'limit' }
  ],
  ['stopped', { type: 'subscribed' }, 'same'],
  ['stopped', { type: 'failed', code: 'CUSTOM_LOG_CAPTURE_FAILED', message: 'late' }, 'same'],
  ['failed', { type: 'stopped', outcome: 'aborted' }, 'same'],
  ['failed', { type: 'connecting' }, 'same']
];

for (const [from, input, expected] of stateCases) {
  test(`nextState: ${from} + ${input.type}`, () => {
    const current: CustomLogCaptureState = states[from];
    const next = nextState(current, input);
    if (expected === 'same') assert.equal(next, current, 'a no-op returns the current state itself');
    else assert.deepEqual(next, expected);
  });
}

test('newestHeldEvent: the newest of the position and the batch, the later delivery on a tie, and only the two fields', () => {
  const named = (n: number, createdDate = `2026-11-05T10:00:0${n}.000Z`) => ({
    createdDate,
    uuid: parseEventUuid(`00000000-0000-4000-8000-00000000000${n}`)!
  });
  const event = (n: number, createdDate?: string) => ({ ...named(n, createdDate), payload: { Message__c: 'dropped' } });
  const cases: [string, ReturnType<typeof named>, ReturnType<typeof event>[], ReturnType<typeof named>][] = [
    ['the batch ends at the newest', named(1), [event(2), event(3)], named(3)],
    ['the batch is older than the position', named(5), [event(2), event(3)], named(5)],
    ['the newest is in the middle of the batch', named(1), [event(2), event(4), event(3)], named(4)],
    ['a tie goes to the later delivery', named(1), [event(2, event(3).createdDate), event(3)], named(3)],
    ['an unreadable position loses', named(1, 'not a date'), [event(2)], named(2)]
  ];
  for (const [label, start, batch, expected] of cases) {
    assert.deepEqual(newestHeldEvent(start, batch), expected, label);
  }
});

test('closesGap: any stored event closes a gap with no bound; otherwise only an event newer than `after`', () => {
  const at = (createdDate: string) => ({ createdDate, uuid });
  assert.equal(closesGap({}, at('2026-10-30T09:00:00.000Z')), true);
  assert.equal(closesGap({ after: '2026-10-30T09:00:00.000Z' }, at('2026-10-30T09:00:00.001Z')), true);
  assert.equal(closesGap({ after: '2026-10-30T09:00:00.000Z' }, at('2026-10-30T09:00:00.000Z')), false);
  assert.equal(closesGap({ after: '2026-10-30T09:00:00.000Z' }, at('2026-10-30T08:59:59.999Z')), false);
});

// ---------------------------------------------------------------------------------------------
// tip proof

const T = NOW.getTime();
const proofSteps: [label: string, steps: (proof: TipProof) => TipProof, atMs: number, coveredMs: number | undefined][] =
  [
    ['nothing proven', proof => proof, T, undefined],
    ['carried coverage stays', () => ({ coveredMs: T - 1_000 }), T, T - 1_000],
    [
      'an acknowledgement proves the tip at once, because every subscription starts at new events',
      proof => proofOnAck(proof, T),
      T + HOUR,
      T + HOUR - CONFIRM_LAG_MS
    ],
    [
      'a drop keeps what was proven until then and nothing after',
      proof => proofOnDown(proofOnAck(proof, T), T + HOUR),
      T + 4 * HOUR,
      T + HOUR - CONFIRM_LAG_MS
    ],
    [
      'the next acknowledgement proves the tip again from then on',
      proof => proofOnAck(proofOnDown(proofOnAck(proof, T), T + HOUR), T + 2 * HOUR),
      T + 3 * HOUR,
      T + 3 * HOUR - CONFIRM_LAG_MS
    ]
  ];

for (const [label, steps, atMs, coveredMs] of proofSteps) {
  test(`tip proof: ${label}`, () => {
    assert.equal(coveredUntilMs(steps({}), atMs), coveredMs);
  });
}
