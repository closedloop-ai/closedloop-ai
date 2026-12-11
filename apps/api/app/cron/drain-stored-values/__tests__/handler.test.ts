import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  drainStoredValues: vi.fn(),
  readStoredValueBacklog: vi.fn(),
  validateCronSecret: vi.fn(),
}));

vi.mock("@/app/stored-values/drain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/stored-values/drain")>()),
  drainStoredValues: mocks.drainStoredValues,
}));
vi.mock("@/app/stored-values/drain-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/stored-values/drain-log")>()),
  readStoredValueBacklog: mocks.readStoredValueBacklog,
}));
vi.mock("@/lib/auth/cron-secret", () => ({
  validateCronSecret: mocks.validateCronSecret,
}));
vi.mock("@/lib/route-utils", () => ({
  scheduleLogFlush: vi.fn(),
  logRequestCompleted: vi.fn(),
}));
vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

import { log } from "@repo/observability/log";
import type { StoredValueDrainSummary } from "@/app/stored-values/drain";
import {
  type StoredValueBacklog,
  StoredValueLogEvent,
} from "@/app/stored-values/drain-log";
import { StoredValuePriority } from "@/app/stored-values/stored-value-types";
import {
  createDrainStoredValuesCronHandler,
  DRAIN_STORED_VALUES_BUDGET_MS,
} from "../handler";

const CRON_REQUEST = "http://localhost/cron/drain-stored-values";
const SUMMARY: StoredValueDrainSummary = {
  marksResolved: 12,
  resolveFailures: 0,
  batches: 3,
  targetsRecomputed: 9,
  targetsSkipped: 0,
  targetsFailed: 0,
  targetsParked: 0,
  slotsBusy: false,
  schemaNotApplied: false,
  databaseUnavailable: false,
  durationMs: 840,
};
const BACKLOG: StoredValueBacklog = {
  marksPending: 4,
  oldestUnregisteredMarkAt: null,
  queuedTargets: {
    [StoredValuePriority.Fresh]: 1,
    [StoredValuePriority.FanOut]: 0,
    [StoredValuePriority.Backfill]: 30,
  },
  oldestPendingAt: {
    [StoredValuePriority.Fresh]: null,
    [StoredValuePriority.FanOut]: null,
    [StoredValuePriority.Backfill]: null,
  },
  parkedTargets: 2,
};

function drainRunEvents(): unknown[] {
  return (log.info as Mock).mock.calls
    .filter(([event]) => event === StoredValueLogEvent.DrainRun)
    .map(([, fields]) => fields);
}

function runCron(): Promise<Response> {
  return createDrainStoredValuesCronHandler()(new Request(CRON_REQUEST));
}

describe("GET /cron/drain-stored-values", () => {
  beforeEach(() => {
    mocks.validateCronSecret.mockReturnValue(null);
    mocks.drainStoredValues.mockResolvedValue(SUMMARY);
    mocks.readStoredValueBacklog.mockResolvedValue(BACKLOG);
  });

  it("drains for the cron's budget and emits one drain_run with the run and the backlog", async () => {
    const response = await runCron();

    expect(response.status).toBe(200);
    expect(mocks.drainStoredValues).toHaveBeenCalledExactlyOnceWith({
      budgetMs: DRAIN_STORED_VALUES_BUDGET_MS,
    });
    expect(drainRunEvents()).toEqual([
      expect.objectContaining({
        batches: SUMMARY.batches,
        durationMs: SUMMARY.durationMs,
        failed: false,
        marksPending: BACKLOG.marksPending,
        queuedTargets: BACKLOG.queuedTargets,
        parkedTargets: BACKLOG.parkedTargets,
      }),
    ]);
  });

  it("still emits one drain_run, marked failed, when the drain throws", async () => {
    mocks.drainStoredValues.mockRejectedValue(new Error("boom"));

    const response = await runCron();

    expect(response.status).toBe(500);
    expect(drainRunEvents()).toEqual([
      expect.objectContaining({
        failed: true,
        marksPending: BACKLOG.marksPending,
      }),
    ]);
  });

  it("still emits one drain_run when the backlog cannot be read", async () => {
    mocks.readStoredValueBacklog.mockRejectedValue(new Error("boom"));

    await runCron();

    expect(drainRunEvents()).toEqual([
      expect.objectContaining({
        batches: SUMMARY.batches,
        failed: true,
        backlogUnread: true,
      }),
    ]);
  });

  it("runs and reports nothing for a request without the cron secret", async () => {
    mocks.validateCronSecret.mockReturnValue(
      new Response(null, { status: 401 })
    );

    const response = await runCron();

    expect(response.status).toBe(401);
    expect(mocks.drainStoredValues).not.toHaveBeenCalled();
    expect(drainRunEvents()).toEqual([]);
  });
});
