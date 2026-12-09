/**
 * ISS-14326 AC-8. The route exists for a budget no refresh run can offer, so
 * the cases that matter are the coverage and queue depth it deliberately does
 * NOT gate on (ISS-14864), and the budget it hands the one session it unparks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyProjectionTally } from "@/app/agent-sessions/service/attribution/session-allocation-projection";

const {
  mockEmitMetric,
  mockAdmitted,
  mockCountClaimable,
  mockCountParked,
  mockCountUnsettled,
  mockDrain,
  mockReadActive,
  mockRelease,
} = vi.hoisted(() => ({
  mockEmitMetric: vi.fn(),
  mockAdmitted: vi.fn(),
  mockCountClaimable: vi.fn(),
  mockCountParked: vi.fn(),
  mockCountUnsettled: vi.fn(),
  mockDrain: vi.fn(),
  mockReadActive: vi.fn(),
  mockRelease: vi.fn(),
}));

vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/agent-sessions/service/attribution/session-allocation-recompute-drain")
    >()),
    drainDueSessionAllocationRecomputes: mockDrain,
  })
);
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitMetric,
}));
vi.mock("@/lib/admitted-attribution-evidence-organizations", () => ({
  admittedAttributionEvidenceOrganizationIds: mockAdmitted,
}));
vi.mock(
  "@/app/agent-sessions/service/attribution/allocation-materialization",
  () => ({
    countOrganizationsNeedingAllocation: mockCountUnsettled,
  })
);
vi.mock("@/app/cron/refresh-stale-allocations/service", () => ({
  readActiveOrganizationIds: mockReadActive,
}));
vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-recompute-queue",
  () => ({
    countClaimableSessionAllocationRecomputes: mockCountClaimable,
    countParkedSessionAllocationRecomputes: mockCountParked,
    releaseParkedSessionAllocationRecomputes: mockRelease,
  })
);

import {
  ALLOCATION_SESSIONS_FIRST_METRIC,
  AllocationRunSource,
  SessionAllocationDrainStop,
} from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import { maxDuration } from "../route";
import {
  RETRY_PARKED_ALLOCATIONS_BUDGET_MS,
  RETRY_PARKED_ALLOCATIONS_PER_SESSION_BUDGET_MS,
  RETRY_PARKED_ALLOCATIONS_SETTLE_MS,
  retryParkedAllocations,
} from "../service";

const PARKED_SESSION = "11111111-1111-7111-8111-111111111111";
const STARTED_AT = 1_000_000;
const ADMITTED = ["org-one", "org-two"];
const DRAINED = {
  abandoned: 0,
  failedOrganizations: 0,
  gated: 0,
  parked: 1,
  queueDepthAtEnd: 0,
  queueDepthAtStart: 1,
  recomputed: 0,
  released: 0,
  requeued: 0,
  rescheduled: 0,
  staleClaim: 0,
  projected: emptyProjectionTally(),
  stoppedBy: SessionAllocationDrainStop.QueueEmpty,
};
const MS_PER_SECOND = 1000;

const SEVEN_STILL_PARKED = 7;

function parkedCensus(total: number, awaitingHuman = 0) {
  return { total, releasable: total - awaitingHuman, awaitingHuman };
}

beforeEach(() => {
  mockCountParked.mockResolvedValue(parkedCensus(1));
  mockCountClaimable.mockResolvedValue(0);
  mockReadActive.mockResolvedValue(ADMITTED);
  mockAdmitted.mockResolvedValue(ADMITTED);
  mockCountUnsettled.mockResolvedValue(0);
  mockRelease.mockResolvedValue([PARKED_SESSION]);
  mockDrain.mockResolvedValue(DRAINED);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("retryParkedAllocations (ISS-14326 AC-8)", () => {
  it("unparks a session even while the ordinary queue holds claimable work", async () => {
    mockCountClaimable.mockResolvedValue(3);

    const summary = await retryParkedAllocations({
      now: () => STARTED_AT,
      startedAt: STARTED_AT,
    });

    expect(mockRelease).toHaveBeenCalledWith(
      { limit: 1 },
      new Date(STARTED_AT)
    );
    expect(mockDrain).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({
      claimable: 3,
      parked: 1,
      parkedAwaitingHuman: 0,
      parkedAfter: 1,
      recomputeQueue: DRAINED,
      unparked: 1,
      unsettledCoverage: 0,
    });
  });

  /**
   * ISS-14864 AC-1. This was AC-8's second gate until the fleet proved its
   * premise wrong: coverage is unsettled whenever one organization has not
   * finished a pass, and the busiest one does not finish within a run's
   * budget, so the condition held in the steady state rather than during a
   * fill. Measured 2026-11-30: 36 requests parked since 2026-11-15, none ever
   * claimed. A park whose only exit is this route cannot wait on a fleet-wide
   * condition no single organization's progress clears.
   *
   * The count is still READ and REPORTED — it is the explanation for a run
   * that releases while a backlog is still being filled — so this fails both
   * against a surviving gate and against dropping the read with it.
   */
  it("releases a parked session while an admitted organization's coverage is unsettled", async () => {
    mockCountUnsettled.mockResolvedValue(1);

    const summary = await retryParkedAllocations({
      now: () => STARTED_AT,
      startedAt: STARTED_AT,
    });

    expect(mockRelease).toHaveBeenCalledWith(
      { limit: 1 },
      new Date(STARTED_AT)
    );
    expect(mockDrain).toHaveBeenCalledTimes(1);
    expect(summary.unparked).toBe(1);
    expect(summary.unsettledCoverage).toBe(1);
    expect(summary.parkedAfter).toBe(1);
  });

  /**
   * A report-only read must not cost the run it reports on. Ahead of the
   * release, a pool timeout on it answered 500 and left the park another hour,
   * and its latency spent the claim's slack, so the session ran without its
   * own budget. Fails against a read that throws past the release or runs
   * before the drain.
   */
  it("releases and drains even when the coverage read throws", async () => {
    mockCountUnsettled.mockRejectedValue(new Error("pool timeout"));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(summary.unparked).toBe(1);
    expect(summary.recomputeQueue).toBe(DRAINED);
    expect(summary.unsettledCoverage).toBeNull();
    expect(mockCountUnsettled.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockDrain.mock.invocationCallOrder[0]
    );
  });

  it("asks about coverage only for the admitted organizations", async () => {
    await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(mockAdmitted).toHaveBeenCalledWith(ADMITTED);
    expect(mockCountUnsettled).toHaveBeenCalledWith(ADMITTED);
  });

  /**
   * ISS-14550 AC-1 gave parking a second reason, and `releaseParkedSession
   * AllocationRecomputes` refuses the new one: an `abandoned` park waits for a
   * human. Gating on the TOTAL therefore let a fleet holding only those pass
   * the guard, release nothing, and spend a 270s-budget drain on ordinary work
   * every hour for as long as the rows sat there. Fails against a guard
   * that reads the total.
   */
  it("does nothing when every parked session is waiting for a human", async () => {
    mockCountParked.mockResolvedValue(parkedCensus(4, 4));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(mockRelease).not.toHaveBeenCalled();
    expect(mockDrain).not.toHaveBeenCalled();
    expect(summary.parked).toBe(4);
    expect(summary.parkedAwaitingHuman).toBe(4);
    expect(summary.unparked).toBe(0);
    expect(summary.parkedAfter).toBeNull();
  });

  /**
   * This route releases one of the four park reasons (ISS-14393), so a fleet
   * whose parked rows all await a human is the steady state rather than a
   * blip, and the coverage read walks every active organization before
   * counting the stale population across the admitted ones. Fails against an
   * order that reads coverage first.
   */
  it("does not pay the fleet-wide coverage read when nothing is releasable", async () => {
    mockCountParked.mockResolvedValue(parkedCensus(4, 4));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(mockReadActive).not.toHaveBeenCalled();
    expect(mockAdmitted).not.toHaveBeenCalled();
    expect(mockCountUnsettled).not.toHaveBeenCalled();
    // Not 0: zero is the read's healthy answer, and this run never issued it.
    expect(summary.unsettledCoverage).toBeNull();
  });

  /**
   * ISS-14864 AC-3. Dropping the coverage gate leaves two ways for a run to
   * report `unparked` zero with rows still parked, and they are not the same
   * health: nothing releasable (every park terminal), and a release that won
   * no row because a concurrent run held them under `SKIP LOCKED`. The summary
   * separates them without a derivation — the first never issues the coverage
   * read or the drain, so both read `null`; the second issues both.
   */
  it("distinguishes a run that released nothing from one with nothing to release", async () => {
    mockRelease.mockResolvedValue([]);

    const contended = await retryParkedAllocations({ startedAt: STARTED_AT });

    mockCountParked.mockResolvedValue(parkedCensus(4, 4));
    const nothingToRelease = await retryParkedAllocations({
      startedAt: STARTED_AT,
    });

    expect(contended.unparked).toBe(0);
    expect(nothingToRelease.unparked).toBe(0);
    expect(contended.unsettledCoverage).toBe(0);
    expect(nothingToRelease.unsettledCoverage).toBeNull();
    expect(contended.recomputeQueue).not.toBeNull();
    expect(nothingToRelease.recomputeQueue).toBeNull();
  });

  it("does nothing when no session is parked", async () => {
    mockCountParked.mockResolvedValue(parkedCensus(0));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(mockRelease).not.toHaveBeenCalled();
    expect(mockDrain).not.toHaveBeenCalled();
    expect(summary.unparked).toBe(0);
  });

  it("unparks one session and drains it on this run's own budget", async () => {
    const summary = await retryParkedAllocations({
      now: () => STARTED_AT,
      startedAt: STARTED_AT,
    });

    expect(mockRelease).toHaveBeenCalledWith(
      { limit: 1 },
      new Date(STARTED_AT)
    );
    expect(mockDrain).toHaveBeenCalledWith(
      expect.objectContaining({
        deadline:
          STARTED_AT +
          RETRY_PARKED_ALLOCATIONS_BUDGET_MS -
          RETRY_PARKED_ALLOCATIONS_SETTLE_MS,
        perSessionBudgetMs: RETRY_PARKED_ALLOCATIONS_PER_SESSION_BUDGET_MS,
        sessionIds: [PARKED_SESSION],
      })
    );
    expect(summary.unparked).toBe(1);
    expect(summary.recomputeQueue).toBe(DRAINED);
  });

  it("drains no other session when the release lost its row to a rival run", async () => {
    mockRelease.mockResolvedValue([]);

    await retryParkedAllocations({
      now: () => STARTED_AT,
      startedAt: STARTED_AT,
    });

    expect(mockDrain).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: [] })
    );
  });

  it("fails the run when the drain throws", async () => {
    mockDrain.mockRejectedValue(new Error("drain exploded"));

    await expect(
      retryParkedAllocations({ startedAt: STARTED_AT })
    ).rejects.toThrow("drain exploded");

    expect(mockRelease).toHaveBeenCalled();
  });

  it("reads the parked count again rather than deriving it", async () => {
    mockCountParked
      .mockResolvedValueOnce(parkedCensus(3))
      .mockResolvedValueOnce(parkedCensus(SEVEN_STILL_PARKED));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(summary.parked).toBe(3);
    expect(summary.unparked).toBe(1);
    expect(summary.parkedAfter).toBe(SEVEN_STILL_PARKED);
    expect(mockCountParked).toHaveBeenCalledTimes(2);

    expect(mockCountParked.mock.invocationCallOrder[1]).toBeGreaterThan(
      mockDrain.mock.invocationCallOrder[0]
    );
  });

  it("still reports the drain summary when the recount throws", async () => {
    mockCountParked
      .mockResolvedValueOnce(parkedCensus(3))
      .mockRejectedValueOnce(new Error("pool timeout"));

    const summary = await retryParkedAllocations({ startedAt: STARTED_AT });

    expect(summary.parkedAfter).toBeNull();
    expect(summary.recomputeQueue).toBe(DRAINED);
    expect(summary.unparked).toBe(1);
  });

  it("keeps the per-session budget strictly inside the drain's window", () => {
    expect(RETRY_PARKED_ALLOCATIONS_PER_SESSION_BUDGET_MS).toBeLessThan(
      RETRY_PARKED_ALLOCATIONS_BUDGET_MS - RETRY_PARKED_ALLOCATIONS_SETTLE_MS
    );
    expect(RETRY_PARKED_ALLOCATIONS_BUDGET_MS).toBeLessThan(
      maxDuration * MS_PER_SECOND
    );
  });

  it("publishes its projections under the retry route's own source", async () => {
    mockDrain.mockResolvedValue({
      ...DRAINED,
      projected: { ...DRAINED.projected, firstAllocation: 1 },
    });

    await retryParkedAllocations();

    expect(
      mockEmitMetric.mock.calls
        .map(([metric]) => metric)
        .filter((metric) => metric?.metric === ALLOCATION_SESSIONS_FIRST_METRIC)
    ).toEqual([
      expect.objectContaining({
        source: AllocationRunSource.RetryCron,
        value: 1,
      }),
    ]);
  });
});
