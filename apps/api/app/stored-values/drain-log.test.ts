import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoredValuePriority } from "./stored-value-types";

type DrainLog = typeof import("./drain-log");
type LogLine = Record<string, unknown>;

const NOW = new Date("2026-11-13T12:00:00.000Z");
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const PARKED_TARGET = {
  valueKey: "session_link_facts",
  targetKey: "019f6b8b-3c2d-7e41-9a10-2b6c8d4e5f70",
  organizationId: "68df578d-c667-7e21-8131-c2dd9071b493",
  attempts: 10,
  errorCode: "22012",
};

let drainLog: DrainLog;
let lines: LogLine[];

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

function backlog(
  oldest: Partial<Record<StoredValuePriority, Date>> = {},
  oldestUnregisteredMarkAt: Date | null = null
) {
  return {
    marksPending: 3,
    oldestUnregisteredMarkAt,
    queuedTargets: {
      [StoredValuePriority.Fresh]: 2,
      [StoredValuePriority.FanOut]: 0,
      [StoredValuePriority.Backfill]: 7,
    },
    oldestPendingAt: {
      [StoredValuePriority.Fresh]: oldest[StoredValuePriority.Fresh] ?? null,
      [StoredValuePriority.FanOut]: oldest[StoredValuePriority.FanOut] ?? null,
      [StoredValuePriority.Backfill]:
        oldest[StoredValuePriority.Backfill] ?? null,
    },
    parkedTargets: 1,
  };
}

function events(name: string): LogLine[] {
  return lines.filter((line) => line.message === name);
}

describe("stored-value drain log events (ISS-13964 AC-023)", () => {
  beforeEach(async () => {
    vi.stubEnv("DD_LOGS_JSON", "1");
    lines = [];
    for (const method of ["info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => {
        lines.push(JSON.parse(line));
      });
    }
    vi.resetModules();
    drainLog = await import("./drain-log");
    lines.length = 0;
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("writes every event as one JSON object carrying its level and status", () => {
    const { StoredValueLogEvent: Event } = drainLog;
    drainLog.logDrainStart({ budgetMs: 240_000 });
    drainLog.logDrainRun(
      backlog({ [StoredValuePriority.Fresh]: ago(5 * MINUTE_MS) }),
      { batches: 4 }
    );
    drainLog.logTargetParked({ ...PARKED_TARGET, reparked: false });
    drainLog.logSchemaNotApplied({ errorCode: "42P01" });

    expect(
      lines.map(({ message, level, status }) => ({ message, level, status }))
    ).toEqual([
      { message: Event.DrainStart, level: "info", status: "info" },
      { message: Event.DrainRun, level: "info", status: "info" },
      { message: Event.BacklogStale, level: "warn", status: "warn" },
      { message: Event.TargetParked, level: "error", status: "error" },
      { message: Event.SchemaNotApplied, level: "info", status: "info" },
    ]);
  });

  it("reports the run's depths and oldest ages by priority on drain_run", () => {
    drainLog.logDrainRun(
      backlog({
        [StoredValuePriority.Fresh]: ago(90 * SECOND_MS),
        [StoredValuePriority.Backfill]: ago(20 * MINUTE_MS),
      }),
      { batches: 4, durationMs: 1200 }
    );

    expect(events(drainLog.StoredValueLogEvent.DrainRun)).toEqual([
      expect.objectContaining({
        batches: 4,
        durationMs: 1200,
        marksPending: 3,
        queuedTargets: { 0: 2, 1: 0, 2: 7 },
        oldestPendingAgeMs: { 0: 90 * SECOND_MS, 1: null, 2: 20 * MINUTE_MS },
        parkedTargets: 1,
      }),
    ]);
    expect(events(drainLog.StoredValueLogEvent.BacklogStale)).toEqual([]);
  });

  it.each([
    {
      label: "a fresh row",
      priority: StoredValuePriority.Fresh,
      staleAfterMs: 5 * MINUTE_MS,
    },
    {
      label: "a fan-out row",
      priority: StoredValuePriority.FanOut,
      staleAfterMs: 5 * MINUTE_MS,
    },
    {
      label: "a backfill row",
      priority: StoredValuePriority.Backfill,
      staleAfterMs: 60 * MINUTE_MS,
    },
  ])(
    "reports backlog_stale for $label at its threshold, not a second before",
    ({ priority, staleAfterMs }) => {
      const { BacklogStale } = drainLog.StoredValueLogEvent;

      drainLog.logDrainRun(
        backlog({ [priority]: ago(staleAfterMs - SECOND_MS) }),
        {}
      );
      expect(events(BacklogStale)).toEqual([]);

      drainLog.logDrainRun(backlog({ [priority]: ago(staleAfterMs) }), {});
      expect(events(BacklogStale)).toEqual([
        expect.objectContaining({ stalePriorities: [priority] }),
      ]);
    }
  );

  it("reports backlog_stale for an unregistered value's mark at 60 minutes, not at 59", () => {
    const { BacklogStale } = drainLog.StoredValueLogEvent;

    drainLog.logDrainRun(backlog({}, ago(59 * MINUTE_MS)), {});
    expect(events(BacklogStale)).toEqual([]);

    drainLog.logDrainRun(backlog({}, ago(60 * MINUTE_MS)), {});
    expect(events(BacklogStale)).toEqual([
      expect.objectContaining({
        stalePriorities: [],
        oldestUnregisteredMarkAgeMs: 60 * MINUTE_MS,
      }),
    ]);
  });
});
