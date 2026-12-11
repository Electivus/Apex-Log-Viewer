/**
 * The pure policy of event capture, apart from the run that applies it: where a run starts, how much
 * it may spend, how long it waits for the first event, how a drain ends, and which public state each
 * transport signal leads to. `capture.ts` holds the run (I/O, timers, watchers); everything here is a
 * function of its input, so the tables in `customLogsCaptureRules.test.ts` cover it without a store.
 */

import {
  CUSTOM_LOG_LIMITS,
  type CustomLogCaptureOutcome,
  type CustomLogCaptureState,
  type CustomLogErrorCode,
  type CustomLogLeaseHolder,
  type CustomLogStoreGap
} from '../contracts.js';
import { assertNever } from '../resolved.js';
import type { EventUuid, ReplayCursor } from './ids.js';
import type { EventCheckpoint, GapReason, OpenGap } from './store.js';

export const FLUSH_MS = 250;
export const FLUSH_MAX = 1_000;
export const STANDBY_POLL_MS = 2_000;
export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000] as const;
/** After this many consecutive auth rebuilds without a `subscribed`, the run fails (credentials are gone, not stale). */
export const MAX_AUTH_REBUILDS = 3;
export const DRAIN_DEFAULT_MS = CUSTOM_LOG_LIMITS.drainMs.default;
/** The longest drain a caller may ask for (`CustomLogCaptureParams.maxDurationMs`). */
export const DRAIN_MAX_MS = CUSTOM_LOG_LIMITS.drainMs.max;
/**
 * Queue bound, by size only. Faye hands over a whole HTTP response at once and Salesforce caps one near 15 MB
 * (measured: 2,600 events of 5.6 KB, 14.6 MB), so the bound holds one response and one 1 MB event. A count bound
 * would trip on a response of small events long before memory mattered, and each trip aborts the transport.
 */
export const QUEUE_MAX_BYTES = 32 * 1024 * 1024;
export const BUDGET_SHARE = 0.5;
export const BUDGET_FALLBACK = 5_000;

/** `DailyDeliveredPlatformEvents` from `/limits`. */
export type Allowance = { remaining: number; max: number };

/**
 * What a run last advanced: the cursor of the last stored event and the newest event stored with it.
 * Replaced by every flush's `advance` (after it resolved) and re-sent unchanged by the clean-end
 * `advance`. Capture never resumes from it: every subscription starts at new events.
 */
export type RunPosition = { readonly cursor: ReplayCursor; readonly lastEvent: EventCheckpoint['lastEvent'] };

export function newestHeldEvent(
  position: EventCheckpoint['lastEvent'],
  held: readonly EventCheckpoint['lastEvent'][]
): EventCheckpoint['lastEvent'] {
  const { createdDate, uuid } = held.reduce(
    (newest, event) => (timeOf(event.createdDate) >= timeOf(newest.createdDate) ? event : newest),
    position
  );
  return { createdDate, uuid };
}

/** A gap decided before a subscription: written before it subscribes. */
export type StartGap = { reason: GapReason; after?: string };

/**
 * Pure: the gap a new subscription opens. Every subscription starts at new events, so whatever was
 * published since the store's last coverage is never delivered.
 *
 *   no checkpoint                     → none: the store starts with this subscription
 *   checkpoint.orgId !== orgId        → orgChanged (after = lastEvent.createdDate): the username now names another org
 *   otherwise                         → notCapturing (after = lastEvent.createdDate): events published between the
 *                                       store's coverage and this subscription were not captured
 *
 * The gap stays open until the first event this subscription stores, which bounds it from above.
 */
export function startGap(input: {
  checkpoint: Pick<EventCheckpoint, 'orgId' | 'lastEvent'> | undefined;
  orgId: string;
}): StartGap | undefined {
  const { checkpoint, orgId } = input;
  if (!checkpoint) return undefined;
  const after = checkpoint.lastEvent.createdDate;
  return checkpoint.orgId !== orgId ? { reason: 'orgChanged', after } : { reason: 'notCapturing', after };
}

/** An unreadable or absent time proves nothing. */
function timeOf(iso: string | undefined): number {
  const ms = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/**
 * What a run has proven about reaching the newest event, for `coveredUntil`. Every subscription starts at new
 * events, so its acknowledgement proves it. Once proven, every event published until CONFIRM_LAG_MS ago has
 * arrived while the transport stays up; a drop ends the proof at that moment, and the next acknowledgement
 * proves it again.
 */
export type TipProof = Readonly<{
  /** Coverage proven before the current subscription, carried from the checkpoint. */
  coveredMs?: number;
  /** The acknowledgement of the current subscription; absent while the transport is down. */
  ackAtMs?: number;
  /** Since when the current subscription is proven at the newest event. */
  tipSinceMs?: number;
}>;

/** How long a live event may take to arrive. A proven run claims coverage up to this long ago, not up to now. */
export const CONFIRM_LAG_MS = 5 * 60 * 1000;

/** Pure: the coverage a run can claim at `nowMs`. */
export function coveredUntilMs(proof: TipProof, nowMs: number): number | undefined {
  if (proof.tipSinceMs === undefined) return proof.coveredMs;
  return Math.max(proof.coveredMs ?? Number.NEGATIVE_INFINITY, proof.tipSinceMs, nowMs - CONFIRM_LAG_MS);
}

/** Pure: a subscribe acknowledgement. A subscription starts at the newest event by definition. */
export const proofOnAck = (proof: TipProof, nowMs: number): TipProof => ({
  ...withClaim(proof, nowMs),
  ackAtMs: nowMs,
  tipSinceMs: nowMs
});

/** Pure: the transport dropped. What was proven up to now stays proven; the next acknowledgement starts over. */
export const proofOnDown = (proof: TipProof, nowMs: number): TipProof => withClaim(proof, nowMs);

function withClaim(proof: TipProof, nowMs: number): TipProof {
  const coveredMs = coveredUntilMs(proof, nowMs);
  return coveredMs === undefined ? {} : { coveredMs };
}

/** Pure: deliveries a run may spend, about: `floor(remaining * BUDGET_SHARE)`, or BUDGET_FALLBACK when /limits could not be read. Checked as events arrive, so one response can overshoot it. */
export function deliveryBudget(allowance: Allowance | undefined): number {
  return allowance === undefined ? BUDGET_FALLBACK : Math.max(0, Math.floor(allowance.remaining * BUDGET_SHARE));
}

/** Milliseconds a reconnect waits, by consecutive attempt (1-based). The last step repeats. */
export const backoffMs = (attempt: number): number =>
  RECONNECT_BACKOFF_MS[Math.min(Math.max(attempt, 1), RECONNECT_BACKOFF_MS.length) - 1]!;

/** Everything that moves the public state. A transport signal, a timer, or the run's own decision. */
export type StateInput =
  | { type: 'connecting' }
  | { type: 'standby'; holder: CustomLogLeaseHolder }
  | { type: 'subscribed' }
  | { type: 'down' }
  /** The transport recovered the same session after `down`: the subscription and its position survived. */
  | { type: 'up' }
  | { type: 'reconnecting'; attempt: number; cause: 'transport' | 'auth' | 'overflow' }
  | { type: 'stopped'; outcome: CustomLogCaptureOutcome }
  | { type: 'failed'; code: CustomLogErrorCode; message: string };

const sameHolder = (a: CustomLogLeaseHolder, b: CustomLogLeaseHolder): boolean =>
  a.surface === b.surface && a.pid === b.pid && a.host === b.host && a.since === b.since;

/**
 * Pure: the next public state. `stopped` and `failed` absorb every input. A transition that changes
 * nothing returns `current` itself, so the caller can tell by identity.
 *
 *   connecting | reconnecting ─ subscribed ─► live
 *   live ─ down ─► reconnecting{transport} ─ up ─► live
 *   any ─ reconnecting | standby | connecting ─► that state
 */
export function nextState(current: CustomLogCaptureState, input: StateInput): CustomLogCaptureState {
  if (current.state === 'stopped' || current.state === 'failed') return current;
  switch (input.type) {
    case 'connecting':
      return current.state === 'connecting' ? current : { state: 'connecting' };
    case 'standby':
      return current.state === 'standby' && sameHolder(current.holder, input.holder)
        ? current
        : { state: 'standby', holder: input.holder };
    case 'subscribed':
      return current.state === 'live' ? current : { state: 'live' };
    case 'down':
      return current.state === 'live' ? { state: 'reconnecting', attempt: 1, cause: 'transport' } : current;
    case 'up':
      return current.state === 'reconnecting' && current.cause === 'transport' ? { state: 'live' } : current;
    case 'reconnecting':
      return { state: 'reconnecting', attempt: input.attempt, cause: input.cause };
    case 'stopped':
      return { state: 'stopped', outcome: input.outcome };
    case 'failed':
      return { state: 'failed', code: input.code, message: input.message };
    default:
      return assertNever(input, 'capture state input');
  }
}

/** Pure: whether a stored event closes the open gap: it is newer than the newest event stored before the gap. */
export function closesGap(gap: { after?: string }, stored: { createdDate: string; uuid: EventUuid }): boolean {
  return gap.after === undefined || stored.createdDate > gap.after;
}

export const storeGapOf = (gap: OpenGap): CustomLogStoreGap => ({
  reason: gap.reason,
  ...(gap.after !== undefined ? { after: gap.after } : {}),
  detectedAt: gap.detectedAt
});
