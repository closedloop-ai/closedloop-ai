import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_BATCH_SIZE, MAX_RETRY_COUNT } from "../log";
import {
  DROP_REPORT_INTERVAL_MS,
  TelemetryDropReason,
  TelemetryFlushFailure,
} from "../log-buffer";
import {
  flushWithBackoff,
  importLogWithFetch,
  isolateExitListeners,
  parseDropReports,
  parseFlushedBody,
  parseUndeliveredReports,
  silenceConsole,
  stubDatadogEnv,
  useDeterministicTimers,
} from "./test-helpers";

const TEST_CEILING = 500;

beforeEach(() => {
  useDeterministicTimers();
  isolateExitListeners();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("bounded drain during a sustained outage (ISS-7219 review)", () => {
  it("keeps intake requests independent of how many logs arrived", async () => {
    const few = await countIntakeRequestsDuringOutage(2);
    const many = await countIntakeRequestsDuringOutage(20);

    expect(many).toBe(few);
    expect(few).toBe(MAX_RETRY_COUNT + 1);
  });

  it("stops re-entering once a cycle has spent its retry budget", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);
    const afterFirstCycle = fetchMock.mock.calls.length;

    await flushWithBackoff(log);

    expect(afterFirstCycle).toBe(MAX_RETRY_COUNT + 1);
    expect(fetchMock.mock.calls.length).toBe((MAX_RETRY_COUNT + 1) * 2);
    expect(log.droppedStats().bufferLength).toBe(MAX_BATCH_SIZE);
    expect(log.droppedStats().cumulativeDropped).toBe(0);
  });
});

describe("poison batch handling (ISS-7219 review)", () => {
  it("never throws out of a log call when metadata is circular", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE - 1; index++) {
      log.info(`entry-${index}`);
    }

    expect(() => log.info("poisoned", circularMeta())).not.toThrow();
    await flushWithBackoff(log);
  });

  it("accounts for a poison entry instead of losing it silently", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE - 1; index++) {
      log.info(`entry-${index}`);
    }
    log.info("poisoned", circularMeta());
    await flushWithBackoff(log);

    const stats = log.droppedStats();
    expect(stats.byReason[TelemetryDropReason.Unserializable]).toBe(1);
    expect(stats.cumulativeDropped).toBe(1);
    expect(stats.bufferLength).toBe(0);
  });

  it("still ships the healthy entries that shared the poison batch", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE - 1; index++) {
      log.info(`entry-${index}`);
    }
    log.info("poisoned", circularMeta());
    await flushWithBackoff(log);

    const shipped = parseFlushedBody<{ message: string }>(fetchMock, 0);
    expect(shipped).toHaveLength(MAX_BATCH_SIZE - 1);
    expect(shipped.at(-1)?.message).toBe(`entry-${MAX_BATCH_SIZE - 2}`);
    expect(shipped.some((entry) => entry.message === "poisoned")).toBe(false);
  });

  it("sends no request at all when every entry in the batch is poison", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`poisoned-${index}`, circularMeta());
    }
    await flushWithBackoff(log);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      log.droppedStats().byReason[TelemetryDropReason.Unserializable]
    ).toBe(MAX_BATCH_SIZE);
  });

  it("does not return a poison entry to the buffer when the intake fails", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE - 1; index++) {
      log.info(`entry-${index}`);
    }
    log.info("poisoned", circularMeta());
    await flushWithBackoff(log);
    const afterFirstOutage = log.droppedStats();

    await flushWithBackoff(log);

    expect(afterFirstOutage.bufferLength).toBe(MAX_BATCH_SIZE - 1);
    expect(afterFirstOutage.byReason[TelemetryDropReason.Unserializable]).toBe(
      1
    );
    expect(
      log.droppedStats().byReason[TelemetryDropReason.Unserializable]
    ).toBe(1);
    expect(log.droppedStats().bufferLength).toBe(MAX_BATCH_SIZE - 1);
  });
});

describe("drop-report throttle on the drain path (ISS-7219 review)", () => {
  it("does not re-report after every automatic drain", async () => {
    stubDatadogEnv(TEST_CEILING);
    const errorSpy = silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    const log = await importLogWithFetch(fetchMock);

    for (let cycle = 0; cycle < 4; cycle++) {
      for (let index = 0; index < MAX_BATCH_SIZE; index++) {
        log.info(`cycle-${cycle}-entry-${index}`);
      }
      await flushWithBackoff(log);
    }

    const reports = parseDropReports<{ reason: string }>(errorSpy);
    expect(reports).toHaveLength(1);
    expect(reports[0].reason).toBe(TelemetryDropReason.IntakeRejected);
    expect(log.droppedStats().cumulativeDropped).toBe(MAX_BATCH_SIZE * 4);
  });
});

describe("drain cleanup after an unexpected error (log.ts:276)", () => {
  it("still emits pending drop counts when the drain throws mid-cycle", async () => {
    stubDatadogEnv(TEST_CEILING);
    vi.spyOn(console, "info").mockImplementation(() => {});
    const errorSpy = throwOnFlushErrorLog(1);
    const fetchMock = vi.fn().mockImplementation(() => {
      if (fetchMock.mock.calls.length <= 2) {
        return Promise.resolve({ ok: false, status: 400 });
      }
      vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
      return Promise.reject(new TypeError("fetch failed"));
    });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE * 3; index++) {
      log.info(`entry-${index}`);
    }
    await vi.advanceTimersByTimeAsync(1000);

    const reports = parseDropReports<DropReport>(errorSpy);
    expect(reports).toHaveLength(2);
    expect(reports[1].count).toBe(MAX_BATCH_SIZE);
  });

  it("does not shrink the next cycle's retry budget when the drain throws", async () => {
    stubDatadogEnv(TEST_CEILING);
    vi.spyOn(console, "info").mockImplementation(() => {});
    throwOnFlushErrorLog(2);
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);
    fetchMock.mockClear();

    await flushWithBackoff(log);

    expect(fetchMock.mock.calls.length).toBe(MAX_RETRY_COUNT + 1);
  });

  it("does not lose the in-flight batch when the drain throws", async () => {
    stubDatadogEnv(TEST_CEILING);
    vi.spyOn(console, "info").mockImplementation(() => {});
    throwOnFlushErrorLog(1);
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);

    const stats = log.droppedStats();
    expect(stats.bufferLength + stats.cumulativeDropped).toBe(MAX_BATCH_SIZE);
    expect(stats.bufferLength).toBe(MAX_BATCH_SIZE);
  });
});

describe("undelivered accounting on the freeze path (log.ts:355)", () => {
  it("records an abandoned cycle when the budget is spent with entries buffered", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);

    const stats = log.droppedStats();
    expect(stats.cumulativeDropped).toBe(0);
    expect(stats.bufferLength).toBe(MAX_BATCH_SIZE);
    expect(stats.cumulativeAbandonedCycles).toBe(1);
  });

  it("reports the at-risk entry count and the failure behind it", async () => {
    stubDatadogEnv(TEST_CEILING);
    const errorSpy = silenceConsole();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);

    const reports = parseUndeliveredReports<UndeliveredReport>(errorSpy);
    expect(reports).toHaveLength(1);
    expect(reports[0].undeliveredEntries).toBe(MAX_BATCH_SIZE);
    expect(reports[0].cumulativeAbandonedCycles).toBe(1);
    expect(reports[0].cause).toBe(TelemetryFlushFailure.TransportError);
  });

  it("counts cycles rather than entries, so one backlog is not tallied twice", async () => {
    stubDatadogEnv(TEST_CEILING);
    silenceConsole();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);
    await flushWithBackoff(log);
    await flushWithBackoff(log);

    const stats = log.droppedStats();
    expect(stats.cumulativeAbandonedCycles).toBe(3);
    expect(stats.bufferLength).toBe(MAX_BATCH_SIZE);
    expect(stats.cumulativeDropped).toBe(0);
  });

  it("does not record an abandoned cycle when the drain completes", async () => {
    stubDatadogEnv(TEST_CEILING);
    const errorSpy = silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < MAX_BATCH_SIZE; index++) {
      log.info(`entry-${index}`);
    }
    await flushWithBackoff(log);

    expect(log.droppedStats().cumulativeAbandonedCycles).toBe(0);
    expect(parseUndeliveredReports<UndeliveredReport>(errorSpy)).toHaveLength(
      0
    );
  });
});

type UndeliveredReport = {
  undeliveredEntries: number;
  cumulativeAbandonedCycles: number;
  cause?: TelemetryFlushFailure;
};

type DropReport = { reason: string; count: number };

function throwOnFlushErrorLog(nth: number): ReturnType<typeof vi.spyOn> {
  let seen = 0;
  return vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    const first = typeof args[0] === "string" ? args[0] : "";
    if (!first.startsWith("[observability] Failed to flush")) {
      return;
    }
    seen++;
    if (seen === nth) {
      throw new Error("console sink failed mid-drain");
    }
  });
}

function circularMeta(): Record<string, unknown> {
  const meta: Record<string, unknown> = { name: "cycle" };
  meta.self = meta;
  return meta;
}

async function countIntakeRequestsDuringOutage(
  batches: number
): Promise<number> {
  stubDatadogEnv(TEST_CEILING);
  silenceConsole();
  const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
  const log = await importLogWithFetch(fetchMock);

  for (let index = 0; index < MAX_BATCH_SIZE * batches; index++) {
    log.info(`entry-${index}`);
  }
  await flushWithBackoff(log);

  const calls = fetchMock.mock.calls.length;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  return calls;
}
