import { onTestFinished, vi } from "vitest";
import {
  TELEMETRY_DROPPED_CATEGORY,
  TELEMETRY_UNDELIVERED_CATEGORY,
  type TelemetryDropReason,
  type TelemetryFlushFailure,
} from "../log-buffer";

const TEST_API_KEY = "dd-api-key-value";

export function importModuleWithFetch<T>(
  fetchMock: ReturnType<typeof vi.fn>,
  importFn: () => Promise<T>
): Promise<T> {
  vi.stubGlobal("fetch", fetchMock);
  vi.resetModules();
  return importFn();
}

export async function importLogWithFetch(fetchMock: ReturnType<typeof vi.fn>) {
  const mod = await importModuleWithFetch(fetchMock, () => import("../log"));
  return mod.log;
}

export function parseFlushedBody<T>(
  fetchMock: ReturnType<typeof vi.fn>,
  callIndex = 0
): T[] {
  const callCount = fetchMock.mock.calls.length;
  if (callIndex >= callCount) {
    throw new Error(
      `parseFlushedBody: no call at index ${callIndex} — fetchMock was called ${callCount} time(s)`
    );
  }
  return JSON.parse(fetchMock.mock.calls[callIndex][1].body as string) as T[];
}

export function stubDatadogEnv(maxBufferEntries: number): void {
  vi.stubEnv("DD_API_KEY", TEST_API_KEY);
  vi.stubEnv("DD_SITE", "datadoghq.com");
  vi.stubEnv("DD_ENV", "test");
  vi.stubEnv("RELEASE_VERSION", "1.0.0");
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc123");
  vi.stubEnv("DD_LOG_BUFFER_MAX_ENTRIES", String(maxBufferEntries));
}

export function silenceConsole(): ReturnType<typeof vi.spyOn> {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  return errorSpy;
}

const BACKOFF_ADVANCE_MS = 1000;

export function useDeterministicTimers(
  isoTime = "2026-08-21T00:00:00.000Z"
): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(isoTime));
}

export async function flushWithBackoff(log: {
  flush: () => Promise<void>;
}): Promise<void> {
  const flushed = log.flush();
  await vi.advanceTimersByTimeAsync(BACKOFF_ADVANCE_MS);
  await flushed;
}

export function isolateExitListeners(): void {
  const inherited = process.listeners("beforeExit");
  process.removeAllListeners("beforeExit");
  onTestFinished(() => {
    process.removeAllListeners("beforeExit");
    for (const listener of inherited) {
      process.on("beforeExit", listener);
    }
  });
}

export type DropReport = {
  reason: TelemetryDropReason;
  count: number;
  cause?: TelemetryFlushFailure;
  httpStatus?: number;
  cumulativeDropped: number;
  cumulativeByReason: Record<TelemetryDropReason, number>;
  bufferLength: number;
  maxBufferEntries: number;
};

export function findReport(
  reports: readonly DropReport[],
  reason: TelemetryDropReason,
  httpStatus?: number
): DropReport {
  const match = reports.find(
    (report) => report.reason === reason && report.httpStatus === httpStatus
  );
  if (!match) {
    throw new Error(
      `no ${reason} report with httpStatus ${httpStatus} among ${reports.length}`
    );
  }
  return match;
}

export function parseDropReports<T>(
  errorSpy: ReturnType<typeof vi.spyOn>
): T[] {
  return parseReports<T>(
    errorSpy,
    TELEMETRY_DROPPED_CATEGORY,
    "telemetryDropped"
  );
}

export function parseUndeliveredReports<T>(
  errorSpy: ReturnType<typeof vi.spyOn>
): T[] {
  return parseReports<T>(
    errorSpy,
    TELEMETRY_UNDELIVERED_CATEGORY,
    "telemetryUndelivered"
  );
}

function parseReports<T>(
  errorSpy: ReturnType<typeof vi.spyOn>,
  category: string,
  field: string
): T[] {
  const reports: T[] = [];
  for (const [line] of errorSpy.mock.calls) {
    if (
      typeof line !== "string" ||
      !line.includes(`"category":"${category}"`)
    ) {
      continue;
    }
    reports.push((JSON.parse(line) as Record<string, T>)[field]);
  }
  return reports;
}

export function deleteEnvForTest(...keys: readonly string[]): void {
  const originals: [string, string | undefined][] = keys.map((key) => [
    key,
    process.env[key],
  ]);
  for (const key of keys) {
    Reflect.deleteProperty(process.env, key);
  }
  onTestFinished(() => {
    for (const [key, value] of originals) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });
}
