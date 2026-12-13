import { stat } from 'node:fs/promises';
import path from 'node:path';

import { AlvError } from '@alv/core';
import type {
  CustomLogCaptureAllowance,
  CustomLogCaptureOutcome,
  CustomLogCaptureResult,
  CustomLogCaptureState,
  CustomLogCaptureUpdate,
  CustomLogRow,
  CustomLogStoreGap
} from '@alv/core/contracts';
import { SfError } from '@salesforce/core';

import { core } from './core.js';

export async function requirePinnedLogin(projectDir: string, targetOrg: string | undefined, signal: AbortSignal) {
  const manifest = await stat(path.join(projectDir, 'sfdx-project.json'));
  if (!manifest.isFile()) throw new Error('The service working directory no longer has sfdx-project.json.');
  const { username } = await core.org.resolve({ targetOrg }, { signal });
  if (username !== targetOrg) {
    throw new Error('The pinned username no longer resolves to its login. Stop the service and start it again.');
  }
}

// What `capture --follow` prints: rows are the data and go to stdout, one line each, so a pipe sees
// nothing else; everything the person needs to know about the run goes to stderr.

const outcomeSentence = {
  timeLimit: 'Stopped: the time limit passed.',
  budget: 'Stopped: the delivery budget is spent.',
  aborted: 'Stopped.',
  capturedElsewhere: 'Not captured here: another process holds this source.',
  notStarted: 'Not started: nothing was subscribed.'
} as const satisfies Record<CustomLogCaptureOutcome, string>;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** `2026-10-30T12:00:01.123Z ERROR integration@example.com Order sync failed`. A missing level or user prints `-`, so the columns keep their place. */
export function rowLine(row: CustomLogRow): string {
  return [row.time, row.level ?? '-', row.user ?? '-', oneLine(row.title ?? '')].join(' ').trimEnd();
}

/** The state as a sentence. `failed` prints nothing: the run rejects with the same code and message right after. */
export function stateLine(state: CustomLogCaptureState, printsRows = true): string | undefined {
  switch (state.state) {
    case 'connecting':
      return 'Connecting.';
    case 'standby': {
      const { surface, pid, host } = state.holder;
      return `Another ${surface} process (pid ${pid} on ${host}) is capturing this source. ${printsRows ? 'Standing by; its rows print here.' : 'Standing by.'}`;
    }
    case 'live':
      return 'Live. Receiving events published from now on; earlier events are never fetched.';
    case 'reconnecting':
      return `Reconnecting (attempt ${state.attempt}, cause: ${state.cause}).`;
    case 'stopped':
      return outcomeSentence[state.outcome];
    case 'failed':
      return undefined;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

export function allowanceLine(allowance: CustomLogCaptureAllowance): string {
  const stops = `This run stops after about ${allowance.budget} deliveries.`;
  return allowance.remaining === undefined || allowance.max === undefined
    ? stops
    : `The org has ${allowance.remaining} of ${allowance.max} daily event deliveries left. ${stops}`;
}

function allowanceAtStartLine(allowance: CustomLogCaptureAllowance): string {
  const budget = `The budget of this run was about ${allowance.budget} deliveries`;
  return allowance.remaining === undefined || allowance.max === undefined
    ? `${budget}.`
    : `${budget}; the org had ${allowance.remaining} of ${allowance.max} daily event deliveries left when it first took the lease.`;
}

function spanOf(gap: CustomLogStoreGap): string {
  if (gap.after && gap.before) return `between ${gap.after} and ${gap.before}`;
  if (gap.after) return `after ${gap.after}`;
  if (gap.before) return `before ${gap.before}`;
  return 'at an unknown time';
}

export function gapLine(gap: CustomLogStoreGap): string {
  return `Events ${spanOf(gap)} may be missing (${gap.reason}).`;
}

export function finishLines(result: CustomLogCaptureResult): string[] {
  return [
    `Delivered ${result.delivered}, stored ${result.stored}. Store: ${result.store.eventsRoot}`,
    ...(result.allowance ? [allowanceAtStartLine(result.allowance)] : []),
    ...result.newGaps.map(gapLine)
  ];
}

/** Prints what changed since the previous update: a state line when the state differs, the allowance once, then the rows. */
export function updatePrinter(streams: { out?: (line: string) => void; err: (line: string) => void }) {
  let lastState: string | undefined;
  let allowanceShown = false;
  return (update: CustomLogCaptureUpdate): void => {
    const state = stateLine(update.capture, streams.out !== undefined);
    if (state !== undefined && state !== lastState) {
      lastState = state;
      streams.err(state);
    }
    if (update.allowance && !allowanceShown) {
      allowanceShown = true;
      streams.err(allowanceLine(update.allowance));
    }
    if (streams.out) for (const row of update.rows) streams.out(rowLine(row));
  };
}

/**
 * What to try next, for each code `capture` rejects with. Core's message says what happened (for the
 * transport codes it is the raw `403::...` text); this says what to do. Every one exits 1.
 */
const nextSteps = {
  INVALID_ARGUMENT: [],
  CUSTOM_LOG_SOURCE_NOT_FOUND: ['Run "sf electivus custom-log sources" to list the source ids.'],
  CUSTOM_LOG_NOT_EVENT_SOURCE: [
    'capture reads platform event sources. Read a record source with "sf electivus custom-log list".',
    'Run "sf electivus custom-log sources" and pick a source whose shape is events.'
  ],
  CUSTOM_LOG_SOURCE_UNAVAILABLE: ['Run "sf electivus custom-log sources" to see why this source is unavailable.'],
  CUSTOM_LOG_UNSUPPORTED_FILTER: ['Leave out --min-level or --user, or map that role in the source definition.'],
  CUSTOM_LOG_STORE_UNAVAILABLE: [
    'Run the command inside a Salesforce project, at or below the directory that holds sfdx-project.json.',
    'The message names the file or directory that cannot be used.'
  ],
  CUSTOM_LOG_DELIVERY_LIMIT: [
    'The org spent its daily platform event delivery allocation. Run the command again later: capture receives the events published from then on.'
  ],
  CUSTOM_LOG_CLIENT_LIMIT: [
    'The org has too many concurrent streaming clients. Close other subscribers, then run the command again.'
  ],
  CUSTOM_LOG_SUBSCRIBE_FORBIDDEN: [
    'The user needs Read access to the platform event object. Grant it with a permission set, or pass another --target-org.'
  ],
  CUSTOM_LOG_CAPTURE_FAILED: ['Run the command again to capture the events published from then on.']
} as const satisfies Record<string, readonly string[]>;

const isRejectionCode = (code: string): code is keyof typeof nextSteps => Object.hasOwn(nextSteps, code);

/** A rejection `capture` documents becomes an `SfError` named by its code, with next steps. Any other error passes through. */
export function withNextSteps(error: unknown): unknown {
  if (!(error instanceof AlvError) || !isRejectionCode(error.code)) return error;
  const steps = nextSteps[error.code];
  return new SfError(error.message, error.code, steps.length > 0 ? [...steps] : undefined, 1, error.cause);
}

/**
 * Runs `run` with a signal that Ctrl-C aborts, and that a closed stdout (`| head -1`) aborts too, so
 * the run still ends with its `aborted` result. `SfCommand` installs a SIGINT handler that exits 130
 * at once, which would skip that result, so this is the only SIGINT handler while `run` is pending.
 * A second Ctrl-C quits.
 */
export async function withInterrupt<T>(
  run: (signal: AbortSignal) => Promise<T>,
  options: { onInterrupt?: () => void; handleTerminate?: boolean } = {}
): Promise<T> {
  const controller = new AbortController();
  const inherited = process.listeners('SIGINT');
  const termination = options.handleTerminate ? process.listeners('SIGTERM') : [];
  process.removeAllListeners('SIGINT');
  const quit = (): void => process.exit(130);
  const interrupted = (): void => {
    process.once('SIGINT', quit);
    options.onInterrupt?.();
    controller.abort();
  };
  const closed = (error: NodeJS.ErrnoException): void => {
    if (error.code === 'EPIPE') controller.abort();
  };
  const terminate = (): void => controller.abort();
  process.once('SIGINT', interrupted);
  if (options.handleTerminate) {
    process.removeAllListeners('SIGTERM');
    process.once('SIGTERM', terminate);
  }
  process.stdout.on('error', closed);
  try {
    return await run(controller.signal);
  } finally {
    process.removeListener('SIGINT', interrupted);
    process.removeListener('SIGINT', quit);
    process.removeListener('SIGTERM', terminate);
    for (const listener of termination) process.on('SIGTERM', listener);
    process.stdout.removeListener('error', closed);
    for (const listener of inherited) process.on('SIGINT', listener);
  }
}
