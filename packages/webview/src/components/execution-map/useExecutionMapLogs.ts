import { useEffect, useMemo, useState } from 'react';
import { linkTransactions, readTransaction } from '@alv/core/executionMap';
import type { ExecutionMapLog } from '@alv/protocol/executionMapMessages';
import { buildCycle, type CycleEntry, type ReadLog } from './cycle';

export type OpenedState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'failed'; error: string }>
  | Readonly<{ status: 'unreadable' }>
  | Readonly<{ status: 'ready'; read: ReadLog }>;

const LOADING: OpenedState = { status: 'loading' };

async function fetchText(fetchLog: typeof fetch, uri: string, signal: AbortSignal): Promise<string> {
  const response = await fetchLog(uri, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

async function readOpened(log: ExecutionMapLog, fetchLog: typeof fetch, signal: AbortSignal): Promise<OpenedState> {
  let source: string;
  try {
    source = await fetchText(fetchLog, log.uri, signal);
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
  try {
    return { status: 'ready', read: { log, transaction: readTransaction(source) } };
  } catch {
    return { status: 'unreadable' };
  }
}

export function useOpenedLog(log: ExecutionMapLog | undefined, fetchLog: typeof fetch, attempt: number): OpenedState {
  const [state, setState] = useState<OpenedState>(LOADING);
  useEffect(() => {
    if (!log) {
      return;
    }
    const controller = new AbortController();
    setState(LOADING);
    void readOpened(log, fetchLog, controller.signal).then(next => {
      if (!controller.signal.aborted) {
        setState(next);
      }
    });
    return () => controller.abort();
  }, [log, fetchLog, attempt]);
  return state;
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const LONGEST_SILENCE = 30_000;
/** Bytes per millisecond of the slowest remote that still gets its logs. */
const SLOWEST = 200;

/** Gives up in time for a remote that never answers, and not before a large log arrives over a slow one. */
async function fetchInTime(log: ExecutionMapLog, fetchLog: typeof fetch, signal: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const giveUp = () => controller.abort();
  signal.addEventListener('abort', giveUp);
  const timer = setTimeout(giveUp, LONGEST_SILENCE + log.sizeBytes / SLOWEST);
  try {
    return await fetchText(fetchLog, log.uri, controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', giveUp);
  }
}

async function readNearby(log: ExecutionMapLog, fetchLog: typeof fetch, signal: AbortSignal): Promise<ReadLog | null> {
  if (log.startedAt === null) {
    return null;
  }
  try {
    return { log, transaction: readTransaction(await fetchInTime(log, fetchLog, signal)) };
  } catch {
    return null;
  }
}

export type NearbyProgress = Readonly<{ done: number; total: number; failed: number }>;

export function useCycle(
  opened: ReadLog | undefined,
  nearby: readonly ExecutionMapLog[] | undefined,
  fetchLog: typeof fetch
): { cycle: CycleEntry | undefined; progress: NearbyProgress | null } {
  const alone = useMemo(() => opened && buildCycle(opened, [], linkTransactions), [opened]);
  const [linked, setLinked] = useState<{ opened: ReadLog; cycle: CycleEntry } | null>(null);
  const [progress, setProgress] = useState<NearbyProgress | null>(null);

  useEffect(() => {
    setProgress(null);
    if (!opened || !nearby) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const readAll = async () => {
      const read: ReadLog[] = [];
      let failed = 0;
      for (const [done, log] of nearby.entries()) {
        setProgress({ done, total: nearby.length, failed });
        await nextTask();
        const result = signal.aborted ? null : await readNearby(log, fetchLog, signal);
        if (signal.aborted) {
          return;
        }
        if (result) {
          read.push(result);
        } else {
          failed++;
        }
      }
      setLinked({ opened, cycle: buildCycle(opened, read, linkTransactions) });
      setProgress({ done: nearby.length, total: nearby.length, failed });
    };
    void readAll();
    return () => controller.abort();
  }, [opened, nearby, fetchLog]);

  return { cycle: linked && linked.opened === opened ? linked.cycle : alone, progress };
}
