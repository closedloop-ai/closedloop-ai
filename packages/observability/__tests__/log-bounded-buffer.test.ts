import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BoundedLogBuffer,
  DROP_REPORT_INTERVAL_MS,
  MAX_BUFFER_ENTRIES,
  MAX_CONFIGURABLE_BUFFER_ENTRIES,
  resolveMaxBufferEntries,
  TelemetryDropReason,
  TelemetryFlushFailure,
} from "../log-buffer";
import {
  type DropReport,
  deleteEnvForTest,
  findReport,
  flushWithBackoff,
  importLogWithFetch,
  isolateExitListeners,
  parseDropReports,
  parseFlushedBody,
  silenceConsole,
  stubDatadogEnv as stubDatadogEnvWithCeiling,
  useDeterministicTimers,
} from "./test-helpers";

const API_KEY = "dd-api-key-value";
const TEST_CEILING = 300;
const IN_FLIGHT_BATCH = 100;
const OVERFLOW_ENTRIES = 250;
const TOTAL_ENTRIES = TEST_CEILING + OVERFLOW_ENTRIES;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function stubDatadogEnv() {
  stubDatadogEnvWithCeiling(TEST_CEILING);
}

function makeStallingFetch() {
  let release: () => void = () => {};
  const fetchMock = vi.fn().mockImplementation(() => {
    if (fetchMock.mock.calls.length === 1) {
      return new Promise((resolve) => {
        release = () => resolve({ ok: true, status: 202 });
      });
    }
    return Promise.resolve({ ok: true, status: 202 });
  });
  return { fetchMock, release: () => release() };
}

describe("bounded telemetry buffer (ISS-7219)", () => {
  it("cannot grow without bound while the intake is stalled", async () => {
    stubDatadogEnv();
    silenceConsole();
    const { fetchMock, release } = makeStallingFetch();
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < TOTAL_ENTRIES; index++) {
      log.info(`entry-${index}`);
    }

    expect(log.droppedStats().bufferLength).toBeLessThanOrEqual(TEST_CEILING);
    expect(log.droppedStats().bufferLength).toBe(TEST_CEILING);

    release();
    await log.flush();
    expect(log.droppedStats().bufferLength).toBe(0);
  });

  it("accounts for every entry it sheds", async () => {
    stubDatadogEnv();
    silenceConsole();
    const { fetchMock, release } = makeStallingFetch();
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < TOTAL_ENTRIES; index++) {
      log.info(`entry-${index}`);
    }

    const stats = log.droppedStats();
    expect(stats.bufferLength + IN_FLIGHT_BATCH + stats.cumulativeDropped).toBe(
      TOTAL_ENTRIES
    );
    expect(stats.cumulativeDropped).toBe(OVERFLOW_ENTRIES - IN_FLIGHT_BATCH);
    expect(stats.byReason[TelemetryDropReason.QueueFull]).toBe(
      stats.cumulativeDropped
    );

    release();
    await log.flush();
  });

  it("sheds the OLDEST entries and ships the newest", async () => {
    stubDatadogEnv();
    silenceConsole();
    const { fetchMock, release } = makeStallingFetch();
    const log = await importLogWithFetch(fetchMock);

    for (let index = 0; index < TOTAL_ENTRIES; index++) {
      log.info(`entry-${index}`);
    }

    release();
    await log.flush();

    const survivors = parseFlushedBody<{ message: string }>(fetchMock, 1);
    expect(survivors[0].message).toBe(`entry-${OVERFLOW_ENTRIES}`);

    const lastCall = fetchMock.mock.calls.length - 1;
    const newest = parseFlushedBody<{ message: string }>(fetchMock, lastCall);
    expect(newest.at(-1)?.message).toBe(`entry-${TOTAL_ENTRIES - 1}`);
  });

  it("counts a batch the intake refuses with a non-retryable status", async () => {
    stubDatadogEnv();
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    const log = await importLogWithFetch(fetchMock);

    log.info("rejected-entry");
    await log.flush();

    const stats = log.droppedStats();
    expect(stats.cumulativeDropped).toBe(1);
    expect(stats.byReason[TelemetryDropReason.IntakeRejected]).toBe(1);
    expect(stats.lastFlushFailure).toBe(TelemetryFlushFailure.ClientError);
  });

  it("keeps a timed-out batch buffered instead of dropping it after 2 retries", async () => {
    stubDatadogEnv();
    silenceConsole();
    const timeout = new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError"
    );
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    useDeterministicTimers();
    const log = await importLogWithFetch(fetchMock);

    log.info("survives-the-outage");
    await flushWithBackoff(log);

    const stats = log.droppedStats();
    expect(stats.cumulativeDropped).toBe(0);
    expect(stats.bufferLength).toBe(1);
    expect(stats.lastFlushFailure).toBe(TelemetryFlushFailure.Timeout);
  });

  it("attempts the exit flush at most once, so a stalled intake cannot wedge shutdown", async () => {
    stubDatadogEnv();
    silenceConsole();
    vi.useFakeTimers();
    isolateExitListeners();
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    const log = await importLogWithFetch(fetchMock);

    log.info("still-here-at-exit");
    process.emit("beforeExit", 0);
    await vi.advanceTimersByTimeAsync(2000);

    const afterFirstExit = fetchMock.mock.calls.length;
    expect(afterFirstExit).toBeGreaterThan(0);
    expect(log.droppedStats().bufferLength).toBe(1);

    for (let index = 0; index < 5; index++) {
      process.emit("beforeExit", 0);
    }
    await vi.advanceTimersByTimeAsync(2000);

    expect(fetchMock.mock.calls.length).toBe(afterFirstExit);
  });

  it("still refuses redirects on the flush that carries the API key", async () => {
    stubDatadogEnv();
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    log.info("egress-guard");
    await log.flush();

    expect(fetchMock.mock.calls[0][1].redirect).toBe("error");
  });

  it("buffers nothing at all when DD_SITE fails the allowlist", async () => {
    vi.stubEnv("DD_API_KEY", API_KEY);
    vi.stubEnv("DD_SITE", "datadoghq.com@attacker.example");
    silenceConsole();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const log = await importLogWithFetch(fetchMock);

    log.info("must.not.egress");
    await log.flush();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(log.droppedStats().bufferLength).toBe(0);
    expect(log.droppedStats().cumulativeDropped).toBe(0);
  });
});

describe("BoundedLogBuffer ceiling", () => {
  it("binds at the default ceiling when no override is configured", () => {
    silenceConsole();
    deleteEnvForTest("DD_LOG_BUFFER_MAX_ENTRIES");
    const buffer = new BoundedLogBuffer<string>(resolveMaxBufferEntries());

    for (let index = 0; index < MAX_BUFFER_ENTRIES + 1; index++) {
      buffer.push(`entry-${index}`);
    }

    expect(buffer.length).toBe(MAX_BUFFER_ENTRIES);
    expect(buffer.stats().cumulativeDropped).toBe(1);
  });

  it.each([
    ["0"],
    ["-1"],
    ["not-a-number"],
    [""],
    ["   "],
    ["1oops"],
    ["1.5"],
    ["1e"],
    ["-1000"],
    ["Infinity"],
    [String(MAX_CONFIGURABLE_BUFFER_ENTRIES + 1)],
    ["9007199254740991"],
  ])("falls back to the default when the override is %s", (configured) => {
    vi.stubEnv("DD_LOG_BUFFER_MAX_ENTRIES", configured);

    expect(resolveMaxBufferEntries()).toBe(MAX_BUFFER_ENTRIES);
  });

  it.each([
    ["1", 1],
    ["250", 250],
    ["  2500  ", 2500],
    [String(MAX_CONFIGURABLE_BUFFER_ENTRIES), MAX_CONFIGURABLE_BUFFER_ENTRIES],
  ])("honours the whole value %s as a ceiling", (configured, expected) => {
    vi.stubEnv("DD_LOG_BUFFER_MAX_ENTRIES", configured);

    expect(resolveMaxBufferEntries()).toBe(expected);
  });

  it("refuses to allocate a ring larger than the hard ceiling", () => {
    silenceConsole();

    expect(() => new BoundedLogBuffer<string>(40_000_000_000)).not.toThrow();
    expect(() => new BoundedLogBuffer<string>(Number.NaN)).not.toThrow();
  });
});

describe("BoundedLogBuffer shed policy", () => {
  it("evicts from the front so the newest entries are the survivors", () => {
    silenceConsole();
    const buffer = new BoundedLogBuffer<string>(3);

    for (const entry of ["a", "b", "c", "d", "e"]) {
      buffer.push(entry);
    }

    expect(buffer.peek()).toEqual(["c", "d", "e"]);
    expect(buffer.stats().cumulativeDropped).toBe(2);
  });

  it("returns a refused batch to the front, where it is shed first", () => {
    silenceConsole();
    const buffer = new BoundedLogBuffer<string>(3);
    buffer.push("d");
    buffer.push("e");
    buffer.push("f");

    buffer.returnBatch(["a", "b", "c"]);

    expect(buffer.peek()).toEqual(["d", "e", "f"]);
    expect(buffer.stats().cumulativeDropped).toBe(3);
  });

  it("clamps a nonsensical ceiling instead of shedding every entry", () => {
    silenceConsole();
    const buffer = new BoundedLogBuffer<string>(-5);

    buffer.push("kept");

    expect(buffer.peek()).toEqual(["kept"]);
    expect(buffer.stats().cumulativeDropped).toBe(0);
  });

  it("never counts a drop that did not happen", () => {
    silenceConsole();
    const buffer = new BoundedLogBuffer<string>(2);

    buffer.recordRejected(0, 400);

    expect(buffer.stats().cumulativeDropped).toBe(0);
    expect(buffer.stats().byReason[TelemetryDropReason.IntakeRejected]).toBe(0);
  });

  it("preserves FIFO order across the ring's wrap point", () => {
    silenceConsole();
    const buffer = new BoundedLogBuffer<number>(4);

    for (const entry of [0, 1, 2, 3]) {
      buffer.push(entry);
    }
    const taken = buffer.takeBatch(3);
    for (const entry of [4, 5, 6, 7]) {
      buffer.push(entry);
    }

    expect(taken).toEqual([0, 1, 2]);
    expect(buffer.peek()).toEqual([4, 5, 6, 7]);
    expect(buffer.stats().cumulativeDropped).toBe(1);
  });

  it("stores an arriving entry at a cost independent of the ceiling", () => {
    silenceConsole();
    const arrivals = 200;
    const small = filledBuffer(SMALL_CEILING);
    const large = filledBuffer(LARGE_CEILING);
    const smallBefore = small.slotWrites;
    const largeBefore = large.slotWrites;

    for (let index = 0; index < arrivals; index++) {
      small.push(`arrival-${index}`);
      large.push(`arrival-${index}`);
    }

    const smallCost = small.slotWrites - smallBefore;
    const largeCost = large.slotWrites - largeBefore;
    expect(largeCost).toBe(smallCost);
    expect(smallCost).toBe(arrivals * 2);
  });

  it("returns a refused batch at a cost set by the batch, not the ceiling", () => {
    silenceConsole();
    const batch = Array.from({ length: 100 }, (_, index) => `refused-${index}`);
    const small = new BoundedLogBuffer<string>(SMALL_RETURN_CEILING);
    const large = new BoundedLogBuffer<string>(LARGE_RETURN_CEILING);

    small.returnBatch(batch);
    large.returnBatch(batch);

    expect(large.slotWrites).toBe(small.slotWrites);
    expect(small.slotWrites).toBe(batch.length);
  });

  it("labels every coalesced count with the group it describes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = silenceConsole();
    const buffer = new BoundedLogBuffer<string>(1);

    buffer.push("a");
    buffer.push("b");
    errorSpy.mockClear();

    buffer.push("c");
    buffer.recordRejected(7, 400);
    buffer.recordRejected(3, 413);

    vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
    buffer.reportPending();

    const reports = parseDropReports<DropReport>(errorSpy);
    const queueFull = findReport(reports, TelemetryDropReason.QueueFull);
    const rejected400 = findReport(
      reports,
      TelemetryDropReason.IntakeRejected,
      400
    );
    const rejected413 = findReport(
      reports,
      TelemetryDropReason.IntakeRejected,
      413
    );

    expect(reports).toHaveLength(3);
    expect(queueFull.count).toBe(1);
    expect(queueFull.httpStatus).toBeUndefined();
    expect(rejected400.count).toBe(7);
    expect(rejected413.count).toBe(3);

    expect(queueFull.cumulativeByReason[TelemetryDropReason.QueueFull]).toBe(2);
    expect(
      rejected400.cumulativeByReason[TelemetryDropReason.IntakeRejected]
    ).toBe(10);
    expect(
      rejected413.cumulativeByReason[TelemetryDropReason.IntakeRejected]
    ).toBe(10);
    expect(queueFull.cumulativeDropped).toBe(12);
    expect(queueFull.maxBufferEntries).toBe(1);
  });

  it("carries each group's own cause rather than the latest one", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = silenceConsole();
    const buffer = new BoundedLogBuffer<string>(1);

    buffer.push("a");
    buffer.push("b");
    errorSpy.mockClear();

    buffer.noteFlushFailure(TelemetryFlushFailure.Timeout);
    buffer.push("shed-during-timeout");
    buffer.noteFlushFailure(TelemetryFlushFailure.TransportError);
    buffer.push("shed-during-transport-error");

    vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
    buffer.reportPending();

    const causes = parseDropReports<DropReport>(errorSpy).map(
      (report) => report.cause
    );
    expect(causes).toContain(TelemetryFlushFailure.Timeout);
    expect(causes).toContain(TelemetryFlushFailure.TransportError);
  });

  it("holds a coalesced report until the window elapses", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = silenceConsole();
    const buffer = new BoundedLogBuffer<string>(1);
    buffer.push("a");
    buffer.push("b");
    errorSpy.mockClear();

    buffer.push("c");
    expect(parseDropReports<DropReport>(errorSpy)).toHaveLength(0);

    buffer.reportPending();
    buffer.reportPending();
    buffer.reportPending();
    expect(parseDropReports<DropReport>(errorSpy)).toHaveLength(0);

    buffer.reportFinal();
    const forced = parseDropReports<DropReport>(errorSpy);
    expect(forced).toHaveLength(1);
    expect(forced[0].count).toBe(1);

    buffer.reportFinal();
    expect(parseDropReports<DropReport>(errorSpy)).toHaveLength(1);
  });

  it("never reports one reason's drops under another reason", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = silenceConsole();
    const buffer = new BoundedLogBuffer<string>(1);

    buffer.push("a");
    buffer.push("b");
    errorSpy.mockClear();

    buffer.push("shed-1");
    buffer.push("shed-2");
    buffer.recordRejected(6, 400);

    vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
    buffer.reportFinal();

    const rows = parseDropReports<DropReport>(errorSpy);
    expect(findReport(rows, TelemetryDropReason.QueueFull).count).toBe(2);
    expect(
      findReport(rows, TelemetryDropReason.IntakeRejected, 400).count
    ).toBe(6);
    expect(
      findReport(rows, TelemetryDropReason.QueueFull).httpStatus
    ).toBeUndefined();
  });

  it("gives each rejection status its own row when a window mixes them", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = silenceConsole();
    const buffer = new BoundedLogBuffer<string>(1);
    buffer.push("a");
    buffer.push("b");
    errorSpy.mockClear();

    buffer.recordRejected(4, 400);
    buffer.recordRejected(1, 422);
    vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
    buffer.reportFinal();

    const rows = parseDropReports<DropReport>(errorSpy);
    expect(rows).toHaveLength(2);
    expect(
      findReport(rows, TelemetryDropReason.IntakeRejected, 400).count
    ).toBe(4);
    expect(
      findReport(rows, TelemetryDropReason.IntakeRejected, 422).count
    ).toBe(1);
  });

  it("coalesces reports without losing a single count", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00.000Z"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const buffer = new BoundedLogBuffer<string>(1);

    for (let index = 0; index < 50; index++) {
      buffer.push(`entry-${index}`);
    }
    const reportsInWindow = errorSpy.mock.calls.length;

    vi.setSystemTime(new Date(Date.now() + DROP_REPORT_INTERVAL_MS + 1));
    buffer.push("after-the-window");

    expect(reportsInWindow).toBe(1);
    expect(errorSpy.mock.calls.length).toBe(2);
    expect(buffer.stats().cumulativeDropped).toBe(50);
  });
});

const SMALL_CEILING = 10;
const LARGE_CEILING = 1000;

const SMALL_RETURN_CEILING = 200;
const LARGE_RETURN_CEILING = 20_000;

function filledBuffer(capacity: number): BoundedLogBuffer<string> {
  const buffer = new BoundedLogBuffer<string>(capacity);
  for (let index = 0; index < capacity; index++) {
    buffer.push(`seed-${index}`);
  }
  return buffer;
}
