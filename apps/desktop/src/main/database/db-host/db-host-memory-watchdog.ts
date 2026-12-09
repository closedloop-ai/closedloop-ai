import os from "node:os";
import {
  getHeapSpaceStatistics,
  getHeapStatistics,
  writeHeapSnapshot,
} from "node:v8";
import {
  defaultProfilingClock,
  type ProfilingClock,
  type ProfilingDbOpRow,
  type ProfilingSink,
  readMonotonicMs,
} from "../../../shared/profiling.js";

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;

const DEFAULT_WARN_HEAP_BYTES = Math.floor(
  0.8 * getHeapStatistics().heap_size_limit
);
const DEFAULT_OP_DELTA_WARN_BYTES = 512 * MIB;
const DEFAULT_SAMPLE_INTERVAL_MS = 2000;

const DEFAULT_RSS_HIGH_WATER_BYTES = Math.min(
  10 * GIB,
  Math.floor(0.75 * os.totalmem())
);

const HEAP_SNAPSHOT_ENV = "CLOSEDLOOP_DBHOST_HEAP_SNAPSHOT";

type Logger = (message: string) => void;

function mib(bytes: number): string {
  return `${Math.round(bytes / MIB)} MB`;
}

export const MemoryPressureLevel = {
  Ok: "ok",
  High: "high",
} as const;

export type MemoryPressureLevel =
  (typeof MemoryPressureLevel)[keyof typeof MemoryPressureLevel];

export function isMemoryPressureLevel(
  value: unknown
): value is MemoryPressureLevel {
  return value === MemoryPressureLevel.Ok || value === MemoryPressureLevel.High;
}

export type MemoryPressure = {
  level: MemoryPressureLevel;
  heapUsed: number;
  rss: number;
};

export function getMemoryPressure(
  sample: { heapUsed: number; rss: number } = process.memoryUsage(),
  opts?: { warnHeapBytes?: number; rssHighWaterBytes?: number }
): MemoryPressure {
  const heapHigh = opts?.warnHeapBytes ?? DEFAULT_WARN_HEAP_BYTES;
  const rssHigh = opts?.rssHighWaterBytes ?? DEFAULT_RSS_HIGH_WATER_BYTES;
  const level: MemoryPressureLevel =
    sample.heapUsed >= heapHigh || sample.rss >= rssHigh
      ? MemoryPressureLevel.High
      : MemoryPressureLevel.Ok;
  return { level, heapUsed: sample.heapUsed, rss: sample.rss };
}

function heapSpaceSummary(): string {
  try {
    return getHeapSpaceStatistics()
      .filter((space) => space.space_used_size > 16 * MIB)
      .map(
        (space) =>
          `${space.space_name}=${mib(space.space_used_size)}/${mib(
            space.space_size
          )}`
      )
      .join(" ");
  } catch {
    return "(heap-space stats unavailable)";
  }
}

export function installProcessCrashLogging(
  log: Logger,
  exit: (code: number) => void = (code) => {
    setImmediate(() => process.exit(code));
  }
): void {
  process.on("uncaughtException", (error) => {
    log(
      `db-host uncaughtException: ${
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error)
      } | heap ${mib(process.memoryUsage().heapUsed)} | ${heapSpaceSummary()}`
    );
    exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    log(
      `db-host unhandledRejection: ${
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : String(reason)
      } | heap ${mib(process.memoryUsage().heapUsed)}`
    );
    exit(1);
  });
}

export type HeapWatchdogOptions = {
  log: Logger;
  snapshotDir?: string;
  warnHeapBytes?: number;
  sampleIntervalMs?: number;
  onPressureChange?: (level: MemoryPressureLevel) => void;
  readMemoryUsage?: () => { heapUsed: number; rss: number };
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
};

export type HeapWatchdog = {
  stop(): void;
};

function reportHeapPressure(
  log: Logger,
  heapUsed: number,
  rss: number,
  warn: number
): void {
  log(
    `db-host HEAP PRESSURE: heapUsed=${mib(heapUsed)} rss=${mib(
      rss
    )} (warn≥${mib(warn)}) | this isolate: ceiling ${mib(
      getHeapStatistics().heap_size_limit
    )}, ${heapSpaceSummary()}`
  );
}

function writeHeapSnapshotSafely(
  log: Logger,
  dir: string,
  heapUsed: number
): void {
  try {
    const path = `${dir}/db-host-local-isolate-${heapUsed}.heapsnapshot`;
    writeHeapSnapshot(path);
    log(
      `db-host wrote heap snapshot of THIS isolate (the sample that tripped the threshold may be another thread's): ${path}`
    );
  } catch (error) {
    log(
      `db-host heap snapshot failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

export function startHeapWatchdog(options: HeapWatchdogOptions): HeapWatchdog {
  const warn = options.warnHeapBytes ?? DEFAULT_WARN_HEAP_BYTES;
  const intervalMs = options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS;
  const snapshotEnabled = process.env[HEAP_SNAPSHOT_ENV] === "1";
  const readMemoryUsage =
    options.readMemoryUsage ?? (() => process.memoryUsage());
  const setIntervalFn = options.setIntervalFn ?? setInterval;
  const clearIntervalFn = options.clearIntervalFn ?? clearInterval;
  let over = false;
  let snapshotWritten = false;
  let lastReportedPressure: MemoryPressureLevel = MemoryPressureLevel.Ok;

  const timer = setIntervalFn(() => {
    const { heapUsed, rss } = readMemoryUsage();
    if (options.onPressureChange) {
      const { level } = getMemoryPressure(
        { heapUsed, rss },
        { warnHeapBytes: warn }
      );
      if (
        level === MemoryPressureLevel.High ||
        lastReportedPressure === MemoryPressureLevel.High
      ) {
        lastReportedPressure = level;
        options.onPressureChange(level);
      }
    }
    if (heapUsed < warn) {
      over = false;
      return;
    }
    if (over) {
      return;
    }
    over = true;
    reportHeapPressure(options.log, heapUsed, rss, warn);
    if (snapshotEnabled && !snapshotWritten && options.snapshotDir) {
      snapshotWritten = true;
      writeHeapSnapshotSafely(options.log, options.snapshotDir, heapUsed);
    }
  }, intervalMs);
  timer.unref?.();

  return {
    stop(): void {
      clearIntervalFn(timer);
    },
  };
}

export async function measureOp<T>(
  label: string,
  log: Logger,
  run: () => Promise<T>,
  opts?: MeasureOpOptions
): Promise<T> {
  const deltaWarn = opts?.opDeltaWarnBytes ?? DEFAULT_OP_DELTA_WARN_BYTES;
  const heapWarn = opts?.warnHeapBytes ?? DEFAULT_WARN_HEAP_BYTES;
  const profiling = opts?.profiling;
  const clock = profiling?.clock ?? defaultProfilingClock;
  const readMemoryUsage =
    opts?.readMemoryUsage ?? (() => process.memoryUsage());
  const startedAt = profiling ? readMonotonicMs(clock) : null;
  const before = readMemoryUsage().heapUsed;
  try {
    return await run();
  } finally {
    if (profiling && startedAt !== null) {
      recordOpDuration(profiling, clock, label, startedAt);
    }
    const after = readMemoryUsage();
    const delta = after.heapUsed - before;
    if (delta >= deltaWarn || after.heapUsed >= heapWarn) {
      log(
        `db-host op "${label}" heap +${mib(delta)} → ${mib(
          after.heapUsed
        )} (rss ${mib(after.rss)})`
      );
    }
  }
}

export type MeasureOpProfiling = {
  sink: ProfilingSink<ProfilingDbOpRow>;
  clock?: ProfilingClock;
};

export type MeasureOpOptions = {
  opDeltaWarnBytes?: number;
  warnHeapBytes?: number;
  profiling?: MeasureOpProfiling;
  readMemoryUsage?: () => { heapUsed: number; rss: number };
};

function recordOpDuration(
  profiling: MeasureOpProfiling,
  clock: ProfilingClock,
  op: string,
  startedAt: number
): void {
  try {
    profiling.sink.append({
      op,
      ms: clock.nowMs() - startedAt,
      ts: clock.nowEpochMs(),
    });
  } catch {}
}
