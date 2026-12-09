import { serialize } from "node:v8";
import {
  defaultProfilingClock,
  type ProfilingClock,
  type ProfilingIpcRow,
  type ProfilingSink,
  readMonotonicMs,
} from "../../shared/profiling.js";

export type ProfilingIpcMain = {
  handle(channel: string, listener: (...args: unknown[]) => unknown): void;
};

export type UninstallIpcProfiling = () => void;

export function installIpcProfiling(
  ipcMain: ProfilingIpcMain,
  sink: ProfilingSink<ProfilingIpcRow>,
  clock: ProfilingClock = defaultProfilingClock
): UninstallIpcProfiling {
  const originalHandle = ipcMain.handle;

  ipcMain.handle = function profilingHandle(
    channel: string,
    listener: (...args: unknown[]) => unknown
  ): void {
    originalHandle.call(
      ipcMain,
      channel,
      wrapHandler(channel, listener, sink, clock)
    );
  };

  return () => {
    ipcMain.handle = originalHandle;
  };
}

export function withIpcProfiling(
  ipcMain: ProfilingIpcMain,
  sink: ProfilingSink<ProfilingIpcRow>,
  register: () => void,
  clock?: ProfilingClock
): void {
  const uninstall = installIpcProfiling(ipcMain, sink, clock);
  try {
    register();
  } finally {
    uninstall();
  }
}

function wrapHandler(
  channel: string,
  listener: (...args: unknown[]) => unknown,
  sink: ProfilingSink<ProfilingIpcRow>,
  clock: ProfilingClock
): (...args: unknown[]) => unknown {
  return (...args: unknown[]): unknown => {
    const startedAt = readMonotonicMs(clock);
    if (startedAt === null) {
      return listener(...args);
    }
    let result: unknown;
    try {
      result = listener(...args);
    } catch (error) {
      record(sink, clock, channel, startedAt);
      throw error;
    }
    if (!isPromiseLike(result)) {
      record(sink, clock, channel, startedAt, result);
      return result;
    }
    return Promise.resolve(result).then(
      (value) => {
        record(sink, clock, channel, startedAt, value);
        return value;
      },
      (error: unknown) => {
        record(sink, clock, channel, startedAt);
        throw error;
      }
    );
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "then") === "function"
  );
}

function record(
  sink: ProfilingSink<ProfilingIpcRow>,
  clock: ProfilingClock,
  channel: string,
  startedAt: number,
  result?: unknown
): void {
  try {
    const ms = clock.nowMs() - startedAt;
    const responseBytes = measureResponseBytes(result);
    sink.append({
      channel,
      ms,
      ...(responseBytes === undefined ? {} : { responseBytes }),
      ts: clock.nowEpochMs(),
    });
  } catch {}
}

function measureResponseBytes(result: unknown): number | undefined {
  if (result === undefined) {
    return undefined;
  }
  try {
    return serialize(result).byteLength;
  } catch {
    return undefined;
  }
}
