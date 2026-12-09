import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyProjectionTally } from "@/app/agent-sessions/service/attribution/session-allocation-projection";
import { SessionAllocationDrainStop } from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";

const mocks = vi.hoisted(() => ({
  refreshStaleAllocations: vi.fn(),
  validateCronSecret: vi.fn(),
  scheduleLogFlush: vi.fn(),
}));

vi.mock("@/app/cron/refresh-stale-allocations/service", () => ({
  refreshStaleAllocations: mocks.refreshStaleAllocations,
}));
vi.mock("@/lib/auth/cron-secret", () => ({
  validateCronSecret: mocks.validateCronSecret,
}));
vi.mock("@/lib/route-utils", () => ({
  scheduleLogFlush: mocks.scheduleLogFlush,
  logRequestCompleted: vi.fn(),
}));
vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

import { log } from "@repo/observability/log";
import { AttributionBackfillStatus } from "@/app/agent-sessions/service/attribution/attribution-backfill";
import {
  createRefreshStaleAllocationsCronHandler,
  REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS,
} from "../handler";
import { maxDuration } from "../route";
import type { AllocationRefreshSummary } from "../service";

const cleanSummary: AllocationRefreshSummary = {
  continuationPending: false,
  parkedOrganizations: 0,
  parkedSessions: 0,
  enqueued: 0,
  organizations: 2,
  refreshedOrganizations: 2,
  gatedOrganizations: 0,
  failedOrganizations: 0,
  status: AttributionBackfillStatus.Completed,
  recomputeQueue: {
    abandoned: 0,
    gated: 0,
    parked: 0,
    requeued: 0,
    failedOrganizations: 0,
    recomputed: 1,
    rescheduled: 0,
    staleClaim: 0,
    released: 0,
    projected: emptyProjectionTally(),
    stoppedBy: SessionAllocationDrainStop.QueueEmpty,
    queueDepthAtStart: 0,
    queueDepthAtEnd: 0,
    recomputeElapsedMs: 0,
    slowestRecomputeElapsedMs: 0,
  },
};

const CRON_REQUEST = "http://localhost/cron/refresh-stale-allocations";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refreshStaleAllocations.mockResolvedValue(cleanSummary);
  mocks.validateCronSecret.mockReturnValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("refresh stale allocations cron handler", () => {
  it("denies before refreshing anything", async () => {
    mocks.validateCronSecret.mockReturnValue(
      Response.json({ ok: false }, { status: 401 })
    );

    const response = await createRefreshStaleAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(401);
    expect(mocks.refreshStaleAllocations).not.toHaveBeenCalled();
    expect(mocks.scheduleLogFlush).not.toHaveBeenCalled();
  });

  it("uses the bounded cron runtime", () => {
    expect(maxDuration).toBe(300);
  });

  it("bounds a run at its own cap when the route passes no option", async () => {
    await createRefreshStaleAllocationsCronHandler()(new Request(CRON_REQUEST));

    expect(mocks.refreshStaleAllocations).toHaveBeenCalledWith(
      REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS,
      expect.objectContaining({ startedAt: expect.any(Number) })
    );
  });

  it("starts the run's clock before the awaited flush, not after it", async () => {
    const ENTRY_MS = Date.UTC(2026, 10, 3);
    const FLUSH_MS = 30_000;
    vi.useFakeTimers();
    vi.setSystemTime(ENTRY_MS);
    vi.mocked(log.flush).mockImplementationOnce(() => {
      vi.setSystemTime(ENTRY_MS + FLUSH_MS);
      return Promise.resolve();
    });

    await createRefreshStaleAllocationsCronHandler()(new Request(CRON_REQUEST));

    expect(mocks.refreshStaleAllocations).toHaveBeenCalledWith(
      REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS,
      { startedAt: ENTRY_MS }
    );
  });

  it("caps a run at a positive, finite number of stored projections", () => {
    expect(REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS).toBeGreaterThan(0);
    expect(Number.isSafeInteger(REFRESH_STALE_ALLOCATIONS_MAX_SESSIONS)).toBe(
      true
    );
  });

  it("honours an explicit cap over its own default", async () => {
    await createRefreshStaleAllocationsCronHandler({ maxSessions: 3 })(
      new Request(CRON_REQUEST)
    );

    expect(mocks.refreshStaleAllocations).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ startedAt: expect.any(Number) })
    );
  });

  it("returns the summary and schedules a log flush", async () => {
    const response = await createRefreshStaleAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      summary: cleanSummary,
    });
    expect(mocks.scheduleLogFlush).toHaveBeenCalledTimes(1);
  });

  it("logs a clean run as complete at info", async () => {
    await createRefreshStaleAllocationsCronHandler()(new Request(CRON_REQUEST));

    expect(log.info).toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh complete",
      cleanSummary
    );
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("warns with the per-organization failure count instead of logging complete", async () => {
    const failedSummary: AllocationRefreshSummary = {
      ...cleanSummary,
      failedOrganizations: 1,
    };
    mocks.refreshStaleAllocations.mockResolvedValue(failedSummary);

    const response = await createRefreshStaleAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(200);
    expect(log.warn).toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh finished with failed organizations",
      failedSummary
    );
    expect(vi.mocked(log.warn).mock.calls[0]?.[1]).toMatchObject({
      failedOrganizations: 1,
    });
    expect(log.info).not.toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh complete",
      expect.anything()
    );
  });

  it("reports a run that enqueued nothing at info, not as a failure", async () => {
    mocks.refreshStaleAllocations.mockResolvedValue({
      ...cleanSummary,
      enqueued: 0,
      organizations: 0,
      refreshedOrganizations: 0,
    });

    const response = await createRefreshStaleAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(200);
    expect(log.info).toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh complete",
      expect.objectContaining({ enqueued: 0 })
    );
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it("answers a thrown refresh with a 500 on its own record", async () => {
    mocks.refreshStaleAllocations.mockRejectedValue(
      new Error("pool exhausted")
    );

    const response = await createRefreshStaleAllocationsCronHandler()(
      new Request(CRON_REQUEST)
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ ok: false });
    expect(log.error).toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh failed",
      { error: "pool exhausted" }
    );
    expect(log.info).not.toHaveBeenCalledWith(
      "[refresh-stale-allocations] refresh complete",
      expect.anything()
    );
    expect(log.warn).not.toHaveBeenCalled();
    expect(mocks.scheduleLogFlush).toHaveBeenCalledTimes(1);
  });
});
