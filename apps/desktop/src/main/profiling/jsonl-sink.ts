import { appendFile } from "node:fs/promises";
import {
  defaultProfilingClock,
  PROFILING_DROPPED_ROWS_KEY,
  type ProfilingClock,
  type ProfilingRow,
} from "../../shared/profiling.js";

const FLUSH_ROW_THRESHOLD = 500;
const MAX_BUFFERED_ROWS = 10_000;
const FLUSH_INTERVAL_MS = 2000;
const CLOSE_DRAIN_TIMEOUT_MS = 2000;

export type JsonlSink = {
  append(row: ProfilingRow): void;
  flush(): void;
  close(): Promise<void>;
};

export type JsonlSinkOptions = {
  clock?: ProfilingClock;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  flushIntervalMs?: number;
  closeTimeoutMs?: number;
  appendFn?: (filePath: string, chunk: string) => Promise<void>;
};

export function createJsonlSink(
  filePath: string,
  options?: JsonlSinkOptions
): JsonlSink {
  const clock = options?.clock ?? defaultProfilingClock;
  const setIntervalFn = options?.setIntervalFn ?? setInterval;
  const clearIntervalFn = options?.clearIntervalFn ?? clearInterval;
  const closeTimeoutMs = options?.closeTimeoutMs ?? CLOSE_DRAIN_TIMEOUT_MS;
  const appendFn =
    options?.appendFn ??
    ((target: string, chunk: string) => appendFile(target, chunk, "utf8"));

  let buffered: string[] = [];
  let droppedRows = 0;
  let inFlight: Promise<void> | null = null;
  let closed = false;

  const flush = (): void => {
    if (inFlight || buffered.length === 0) {
      return;
    }
    const batchRows = buffered.length;
    const chunk = `${buffered.join("\n")}\n`;
    buffered = [];
    try {
      const write = appendFn(filePath, chunk)
        .catch(() => {
          droppedRows += batchRows;
        })
        .then(() => {
          if (inFlight === write) {
            inFlight = null;
          }
        });
      inFlight = write;
    } catch {
      droppedRows += batchRows;
    }
  };

  const timer = setIntervalFn(
    flush,
    options?.flushIntervalMs ?? FLUSH_INTERVAL_MS
  );
  timer.unref?.();

  return {
    append(row: ProfilingRow): void {
      if (closed) {
        return;
      }
      try {
        if (buffered.length >= MAX_BUFFERED_ROWS) {
          const shed = Math.floor(MAX_BUFFERED_ROWS / 2);
          buffered.splice(0, shed);
          droppedRows += shed;
        }
        buffered.push(JSON.stringify(row));
        if (buffered.length >= FLUSH_ROW_THRESHOLD) {
          flush();
        }
      } catch {}
    },
    flush,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      clearIntervalFn(timer);
      await withTimeout(drainThenMarkLoss(), closeTimeoutMs);
    },
  };

  async function drain(): Promise<void> {
    while (inFlight || buffered.length > 0) {
      if (inFlight) {
        await inFlight;
        continue;
      }
      flush();
    }
  }

  async function drainThenMarkLoss(): Promise<void> {
    await drain();
    if (droppedRows === 0) {
      return;
    }
    buffered.push(
      JSON.stringify({
        [PROFILING_DROPPED_ROWS_KEY]: droppedRows,
        ts: readEpochMs(clock),
      })
    );
    droppedRows = 0;
    await drain();
  }
}

function readEpochMs(clock: ProfilingClock): number {
  try {
    return clock.nowEpochMs();
  } catch {
    return 0;
  }
}

async function withTimeout(
  work: Promise<void>,
  timeoutMs: number
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    timer.unref?.();
  });
  try {
    await Promise.race([work, bound]);
  } catch {
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
