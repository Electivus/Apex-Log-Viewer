/**
 * The Execution Map editor panel, one per log file. The webview reads the logs itself through `uri`, as the Log Viewer does,
 * so a log body never crosses a message. The host only says which logs there are.
 */

export type ExecutionMapLog = Readonly<{
  logId: string;
  fileName: string;
  /** A webview resource URI. */
  uri: string;
  sizeBytes: number;
  /** Milliseconds since the epoch. `null` when the log does not say on which day or in which time zone it ran. */
  startedAt: number | null;
}>;

export type ExecutionMapToWebviewMessage =
  | Readonly<{ type: 'executionMapInit'; locale: string; opened: ExecutionMapLog }>
  /** Follows each `executionMapInit` and answers each `executionMapDownloadNearby`. A later one replaces it. */
  | Readonly<{
      type: 'executionMapNearby';
      /** Downloaded logs of the same org that started near the opened one. They may have nothing to do with it. */
      nearby: readonly ExecutionMapLog[];
      /** How many more there were than the panel reads. */
      omitted: number;
      /** The org can be asked for the logs of that time that are not here. */
      canDownload: boolean;
    }>;

export type ExecutionMapFromWebviewMessage =
  | Readonly<{ type: 'executionMapReady' }>
  /** Accepted only for a log the panel has announced. Opens it in the Log Viewer. */
  | Readonly<{ type: 'executionMapOpenLog'; logId: string }>
  /** Downloads the logs of the org that started near the opened one. Answered also after a failure or a cancel. */
  | Readonly<{ type: 'executionMapDownloadNearby' }>;

const MAX_LOG_ID_LENGTH = 255;

export function parseExecutionMapFromWebviewMessage(raw: unknown): ExecutionMapFromWebviewMessage | undefined {
  if (!raw || typeof raw !== 'object' || !('type' in raw)) {
    return undefined;
  }
  switch (raw.type) {
    case 'executionMapReady':
      return { type: 'executionMapReady' };
    case 'executionMapDownloadNearby':
      return { type: 'executionMapDownloadNearby' };
    case 'executionMapOpenLog':
      return 'logId' in raw &&
        typeof raw.logId === 'string' &&
        raw.logId.length > 0 &&
        raw.logId.length <= MAX_LOG_ID_LENGTH
        ? { type: 'executionMapOpenLog', logId: raw.logId }
        : undefined;
    default:
      return undefined;
  }
}
