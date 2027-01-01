import { constants, promises as fs } from 'node:fs';
import path from 'node:path';

import { ensureRealDirectoryPath } from './localStore/workspaceFs.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
export const RELATED_WINDOW_MS = 10 * MINUTE_MS;
const MAX_LOGS = 50;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

/** An anonymous execution writes its whole source before the first event, so a few lines are not always enough. */
const MAX_HEAD_BYTES = 64 * 1024;
const HEAD_CHUNK_BYTES = 4 * 1024;
const CONCURRENT_READS = 8;

const LOG_FILE = /^(07L[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?)\.log$/;
/** The fraction counts milliseconds and has no leading zeros: `.3` is 3 ms. */
const FIRST_EVENT = /^(\d{1,2}):(\d{2}):(\d{2})\.(\d+) \(\d+\)\|/m;
/** The last field is the offset in force. The zone name before it can state the one without daylight saving time. */
const USER_INFO = /^\d{1,2}:\d{2}:\d{2}\.\d+ \(\d+\)\|USER_INFO\|.*\|GMT(?:Z|([+-])(\d{2}):(\d{2}))$/m;

export type StoredLogStart = Readonly<{
  filePath: string;
  workspaceRoot: string;
  /** Milliseconds since the epoch. */
  startedAt: number;
  /** The day folders of the same org that can hold a related log, its own folder first. One may not exist. */
  dayFolders: readonly string[];
}>;

export type RelatedLog = Readonly<{ logId: string; filePath: string; sizeBytes: number; startedAt: number }>;

export type RelatedLogs = Readonly<{
  /** The nearest in time first. */
  logs: readonly RelatedLog[];
  /** How many more started in the window, over the limits on the count and on the total size. */
  omitted: number;
}>;

/**
 * `undefined` when nothing says when the log ran: it is outside `apexlogs/orgs/<safe-org>/logs/<YYYY-MM-DD>/`, or its
 * first lines do not state the time zone of the user.
 */
export async function readStoredLogStart(logPath: string): Promise<StoredLogStart | undefined> {
  const filePath = path.resolve(logPath);
  const dayFolder = path.dirname(filePath);
  const logsFolder = path.dirname(dayFolder);
  const orgsFolder = path.dirname(path.dirname(logsFolder));
  const apexlogsFolder = path.dirname(orgsFolder);
  const workspaceRoot = path.dirname(apexlogsFolder);
  if (
    !LOG_FILE.test(path.basename(filePath)) ||
    path.basename(logsFolder) !== 'logs' ||
    path.basename(orgsFolder) !== 'orgs' ||
    path.basename(apexlogsFolder) !== 'apexlogs' ||
    !(await isStoreFolder(workspaceRoot, dayFolder))
  ) {
    return undefined;
  }
  const startedAt = (await readStart(filePath))?.startedAt;
  if (startedAt === undefined) return undefined;
  const nearbyDays = [startedAt - RELATED_WINDOW_MS, startedAt + RELATED_WINDOW_MS].map(time =>
    path.join(logsFolder, new Date(time).toISOString().slice(0, 10))
  );
  return { filePath, workspaceRoot, startedAt, dayFolders: [...new Set([dayFolder, ...nearbyDays])] };
}

/** The logs of the same org that started within 10 minutes of `opened`, before or after it. */
export async function findRelatedLogs(opened: StoredLogStart): Promise<RelatedLogs> {
  const candidates: string[] = [];
  for (const folder of opened.dayFolders) {
    if (!(await isStoreFolder(opened.workspaceRoot, folder))) continue;
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const filePath = path.join(folder, entry.name);
      if (entry.isFile() && LOG_FILE.test(entry.name) && filePath !== opened.filePath) candidates.push(filePath);
    }
  }

  const inWindow: RelatedLog[] = [];
  for (let first = 0; first < candidates.length; first += CONCURRENT_READS) {
    const batch = candidates.slice(first, first + CONCURRENT_READS);
    for (const log of await Promise.all(batch.map(readStart))) {
      if (log && Math.abs(log.startedAt - opened.startedAt) <= RELATED_WINDOW_MS) inWindow.push(log);
    }
  }
  const { chosen, omitted } = chooseNearest(inWindow, opened.startedAt);
  return { logs: chosen, omitted: omitted.length };
}

export function chooseNearest<T extends Omit<RelatedLog, 'filePath'>>(
  logs: readonly T[],
  startedAt: number
): { chosen: T[]; omitted: T[] } {
  const distance = (log: T): number => Math.abs(log.startedAt - startedAt);
  const chosen: T[] = [];
  const omitted: T[] = [];
  let totalBytes = 0;
  for (const log of [...logs].sort((a, b) => distance(a) - distance(b) || a.logId.localeCompare(b.logId))) {
    if (chosen.length === MAX_LOGS || totalBytes + log.sizeBytes > MAX_TOTAL_BYTES) {
      omitted.push(log);
      continue;
    }
    chosen.push(log);
    totalBytes += log.sizeBytes;
  }
  return { chosen, omitted };
}

async function isStoreFolder(workspaceRoot: string, folder: string): Promise<boolean> {
  try {
    return await ensureRealDirectoryPath(workspaceRoot, folder, false, true);
  } catch {
    return false;
  }
}

async function readStart(filePath: string): Promise<RelatedLog | undefined> {
  const logId = LOG_FILE.exec(path.basename(filePath))?.[1];
  if (!logId) return undefined;
  let file: fs.FileHandle;
  try {
    // O_NOFOLLOW does not exist on Windows.
    file = await fs.open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return undefined;
  }
  try {
    const startedAt = startTime(path.basename(path.dirname(filePath)), await readHead(file));
    return startedAt === undefined ? undefined : { logId, filePath, sizeBytes: (await file.stat()).size, startedAt };
  } catch {
    return undefined;
  } finally {
    await file.close();
  }
}

async function readHead(file: fs.FileHandle): Promise<string> {
  const buffer = Buffer.alloc(MAX_HEAD_BYTES);
  let length = 0;
  while (length < MAX_HEAD_BYTES) {
    const { bytesRead } = await file.read(buffer, length, HEAD_CHUNK_BYTES, length);
    length += bytesRead;
    if (bytesRead === 0 || USER_INFO.test(buffer.toString('latin1', 0, length))) break;
  }
  return buffer.toString('latin1', 0, length);
}

/** `utcDay` is the folder of the log. The clock of the log is in the time zone of the user. */
function startTime(utcDay: string, head: string): number | undefined {
  const midnight = Date.parse(`${utcDay}T00:00:00Z`);
  const clock = FIRST_EVENT.exec(head)?.slice(1).map(Number);
  const zone = USER_INFO.exec(head);
  if (Number.isNaN(midnight) || !clock || !zone) return undefined;
  const [hours = 0, minutes = 0, seconds = 0, milliseconds = 0] = clock;
  const offset = (Number(zone[2] ?? 0) * 60 + Number(zone[3] ?? 0)) * MINUTE_MS * (zone[1] === '-' ? -1 : 1);
  const utc = ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds - offset;
  return midnight + (((utc % DAY_MS) + DAY_MS) % DAY_MS);
}
