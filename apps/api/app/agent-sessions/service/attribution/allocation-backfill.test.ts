/**
 * ISS-13132 AC-1 through AC-4 and AC-7 for the runner's own behavior: the bound
 * it enqueues under, what it counts, and what it reports while it runs.
 *
 * ISS-14393 replaced the per-organization walk with ONE fleet-wide selection,
 * so the paging, cursor and rotation-order cases are gone with the mechanics
 * they described; the budget, counting, coverage and deadline subjects they
 * shared are kept below, and the fairness the rotation used to provide is now
 * asserted directly.
 *
 * The sibling integration suite proves the predicate and the rows; this proves
 * the runner, with the selection and the enqueue faked so a population can be
 * shaped per case.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const emitTelemetryMetric = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric,
}));

const enqueueSessionAllocationRecomputes = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-recompute-queue", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("./session-allocation-recompute-queue")
  >()),
  enqueueSessionAllocationRecomputes,
}));

const readSessionsNeedingAllocation = vi.hoisted(() => vi.fn());
const readAllocationMaterializationCoverage = vi.hoisted(() => vi.fn());
vi.mock("./allocation-materialization", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./allocation-materialization")>()),
  readAllocationMaterializationCoverage,
  readSessionsNeedingAllocation,
}));

const { AllocationMaterializationReason } = await import(
  "./allocation-materialization"
);
const { AttributionBackfillStatus } = await import("./attribution-backfill");
/** Above every fixture here, so only a case that sets its own budget is bounded by one. */
const TEST_MAX_SESSIONS = 1000;
const { ALLOCATION_BACKFILL_PROGRESS_METRIC, runAllocationBackfill } =
  await import("./allocation-backfill");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORGANIZATION = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
beforeEach(() => {
  readAllocationMaterializationCoverage.mockResolvedValue({
    materialized: 0,
    sessions: 0,
  });

  enqueueSessionAllocationRecomputes.mockImplementation(
    (input: { sessionIds: readonly string[] }) =>
      Promise.resolve(input.sessionIds.length)
  );
});

describe("runAllocationBackfill", () => {
  it("separates sessions that never had a projection from ones whose stored projection went stale", async () => {
    givenSelection([
      session(0, AllocationMaterializationReason.Absent),
      session(1, AllocationMaterializationReason.StaleSessionWrite),
      session(2, AllocationMaterializationReason.StalePolicyVersion),
    ]);

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION],
    });

    expect(outcome.organizations[ORGANIZATION]?.selectedByReason).toEqual({
      [AllocationMaterializationReason.Absent]: 1,
      [AllocationMaterializationReason.StaleContractVersion]: 0,
      [AllocationMaterializationReason.StalePolicyVersion]: 1,
      [AllocationMaterializationReason.StaleSessionWrite]: 1,
    });
  });

  it("enqueues each selected session alone, not as a sibling group", async () => {
    givenSelection([session(0, AllocationMaterializationReason.Absent)]);

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION],
    });

    // The whole call, not just `alone`: `implementationPendingSessionIds`
    // being empty is what keeps a fill from marking a session pending, and an
    // `objectContaining` leaves it free to drift.
    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledWith({
      alone: true,
      implementationPendingSessionIds: new Set(),
      organizationId: ORGANIZATION,
      sessionIds: [sessionId(0)],
    });
  });

  /**
   * ISS-14393 AC-1: one read for the whole fleet, given the admitted set as a
   * membership test. A second call, or a call carrying a single organization,
   * is the per-organization walk coming back.
   *
   * The read is bounded by the enqueue budget plus one row — the extra row is
   * how the run learns it left work behind — so this pins the bound as well as
   * the call count. One statement, still no ORDER BY.
   */
  it("reads one bounded selection for every admitted organization at once", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0],
      [OTHER_ORGANIZATION]: [1],
    });

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });

    expect(readSessionsNeedingAllocation).toHaveBeenCalledTimes(1);
    expect(readSessionsNeedingAllocation).toHaveBeenCalledWith({
      limit: TEST_MAX_SESSIONS + 1,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });
  });

  /**
   * The overflow row is the completeness signal: selecting more than the
   * budget means the next run has work left. Fails against a run that derives
   * it from whether every selected row was admitted, which the bound made
   * always true once the statement stopped returning the whole population.
   */
  it("reports work left behind when the selection overflows the budget", async () => {
    givenSessionsByOrganization({ [ORGANIZATION]: [0, 1, 2] });

    const outcome = await runAllocationBackfill({
      maxSessions: 2,
      organizationIds: [ORGANIZATION],
      skipCoverageWhenUnsettled: true,
    });

    expect(readSessionsNeedingAllocation).toHaveBeenCalledWith({
      limit: 3,
      organizationIds: [ORGANIZATION],
    });
    expect(outcome.enqueuedEverythingSelected).toBe(false);
    expect(outcome.organizations[ORGANIZATION]?.enqueued).toBe(2);
    expect(outcome.status).toBe(AttributionBackfillStatus.Running);
  });

  it("stops at the session budget and reports the run as unfinished", async () => {
    givenSelection(
      Array.from({ length: 6 }, (_, index) =>
        session(index, AllocationMaterializationReason.Absent)
      )
    );

    const outcome = await runAllocationBackfill({
      maxSessions: 4,
      organizationIds: [ORGANIZATION],
    });

    expect(outcome.status).toBe(AttributionBackfillStatus.Running);
    expect(outcome.enqueuedEverythingSelected).toBe(false);
    expect(outcome.organizations[ORGANIZATION]?.enqueued).toBe(4);
  });

  /**
   * The budget comes off the front of the selection, in whatever order the
   * planner returned it. ISS-14393 withdrew the fairness question rather than
   * deferring it, so this pins only that the bound holds and that the grouping
   * the enqueue needs survives it — not which organization got the budget.
   */
  it("groups the admitted sessions under their own organizations", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0, 1],
      [OTHER_ORGANIZATION]: [2],
    });

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });

    expect(outcome.organizations[ORGANIZATION]?.enqueued).toBe(2);
    expect(outcome.organizations[OTHER_ORGANIZATION]?.enqueued).toBe(1);
    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledWith({
      alone: true,
      implementationPendingSessionIds: new Set(),
      organizationId: OTHER_ORGANIZATION,
      sessionIds: [sessionId(2)],
    });
  });

  it("reports Completed only when every session holds a projection after the run", async () => {
    givenSelection([session(0, AllocationMaterializationReason.Absent)]);
    readAllocationMaterializationCoverage.mockResolvedValue({
      materialized: 0,
      sessions: 1,
    });

    const refused = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION],
    });
    expect(refused.status).toBe(AttributionBackfillStatus.Running);

    givenSelection([session(0, AllocationMaterializationReason.Absent)]);
    readAllocationMaterializationCoverage.mockResolvedValue({
      materialized: 1,
      sessions: 1,
    });
    const settled = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION],
    });
    expect(settled.status).toBe(AttributionBackfillStatus.Completed);
  });

  it("carries the organization's denominator on every progress report", async () => {
    givenSelection([session(0, AllocationMaterializationReason.Absent)]);
    readAllocationMaterializationCoverage.mockResolvedValue({
      materialized: 3,
      sessions: 9,
    });
    const seen: { materialized: number; sessions: number }[] = [];

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      onProgress: ({ counts }) => {
        seen.push({
          materialized: counts.materialized,
          sessions: counts.sessions,
        });
      },
      organizationIds: [ORGANIZATION],
    });

    expect(seen).toEqual([{ materialized: 3, sessions: 9 }]);
  });

  it("emits the progress metric for the organization it enqueued for", async () => {
    givenSelection([session(0, AllocationMaterializationReason.Absent)]);
    readAllocationMaterializationCoverage.mockResolvedValue({
      materialized: 2,
      sessions: 5,
    });

    await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION],
    });

    expect(emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        enqueued: 1,
        materialized: 2,
        metric: ALLOCATION_BACKFILL_PROGRESS_METRIC,
        organizationId: ORGANIZATION,
        sessions: 5,
      })
    );
  });

  it("names every organization's denominator, including one with no work", async () => {
    givenSessionsByOrganization({ [ORGANIZATION]: [0, 1] });
    readAllocationMaterializationCoverage.mockImplementation(
      (organizationId: string) =>
        Promise.resolve(
          organizationId === ORGANIZATION
            ? { materialized: 2, sessions: 7 }
            : { materialized: 0, sessions: 11 }
        )
    );

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });

    expect(outcome.organizations[ORGANIZATION]?.enqueued).toBe(2);
    expect(outcome.organizations[OTHER_ORGANIZATION]?.enqueued).toBe(0);
    expect(outcome.organizations[ORGANIZATION]?.sessions).toBe(7);
    // The organization with nothing stale still publishes its own denominator
    // rather than a zero that would read as "nothing to materialize".
    expect(outcome.organizations[OTHER_ORGANIZATION]?.sessions).toBe(11);
    expect(outcome.organizations[OTHER_ORGANIZATION]?.materialized).toBe(0);
  });

  it("reads coverage for every named organization by default when the run is unsettled", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0, 1],
      [OTHER_ORGANIZATION]: [2],
    });

    await runAllocationBackfill({
      maxSessions: 1,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });

    // The first call is the enqueueing organization's own progress read; the
    // unreached organization is only named by the post-run loop.
    expect(readAllocationMaterializationCoverage.mock.calls).toEqual([
      [ORGANIZATION],
      [ORGANIZATION],
      [OTHER_ORGANIZATION],
    ]);
  });

  it("makes no coverage reads for an unsettled run when told to skip them", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0, 1],
      [OTHER_ORGANIZATION]: [2],
    });

    const outcome = await runAllocationBackfill({
      maxSessions: 1,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
      skipCoverageWhenUnsettled: true,
    });

    expect(readAllocationMaterializationCoverage.mock.calls).toEqual([
      [ORGANIZATION],
    ]);
    expect(outcome.status).toBe(AttributionBackfillStatus.Running);
    expect(outcome.organizations[OTHER_ORGANIZATION]?.enqueued).toBe(0);
  });

  it("still reads each organization's coverage once when the run enqueued everything", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0],
      [OTHER_ORGANIZATION]: [1],
    });
    readAllocationMaterializationCoverage.mockResolvedValue({
      materialized: 1,
      sessions: 1,
    });

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
      skipCoverageWhenUnsettled: true,
    });

    // One progress read per enqueueing organization, then one post-run read
    // per named organization.
    expect(readAllocationMaterializationCoverage.mock.calls).toEqual([
      [ORGANIZATION],
      [OTHER_ORGANIZATION],
      [ORGANIZATION],
      [OTHER_ORGANIZATION],
    ]);
    expect(outcome.status).toBe(AttributionBackfillStatus.Completed);
  });

  it("selects a repeated organization once and keeps its counts", async () => {
    givenSessionsByOrganization({ [ORGANIZATION]: [0, 1] });

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      organizationIds: [ORGANIZATION, ORGANIZATION],
    });

    expect(readSessionsNeedingAllocation).toHaveBeenCalledWith({
      limit: TEST_MAX_SESSIONS + 1,
      organizationIds: [ORGANIZATION],
    });
    expect(outcome.organizations[ORGANIZATION]?.enqueued).toBe(2);
  });

  it("stops before an organization once the deadline has passed", async () => {
    givenSessionsByOrganization({
      [ORGANIZATION]: [0],
      [OTHER_ORGANIZATION]: [1],
    });

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      // The deadline passes once anything has been enqueued, which is the
      // case's subject. Counting calls instead would pin how often the run
      // polls the deadline, and the run polls it once more since it checks
      // before the selection as well.
      isPastDeadline: () =>
        enqueueSessionAllocationRecomputes.mock.calls.length > 0,
      organizationIds: [ORGANIZATION, OTHER_ORGANIZATION],
    });

    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledTimes(1);
    expect(outcome.enqueuedEverythingSelected).toBe(false);
    expect(outcome.organizations[OTHER_ORGANIZATION]?.enqueued).toBe(0);
  });

  /**
   * The selection is the run's most expensive statement, so a run that starts
   * past its deadline must not issue it: the caller reserved that window to
   * report in, and the run would enqueue nothing with what it read. Fails
   * against a deadline checked only per organization.
   */
  it("issues no selection at all when the deadline has already passed", async () => {
    givenSessionsByOrganization({ [ORGANIZATION]: [0] });

    const outcome = await runAllocationBackfill({
      maxSessions: TEST_MAX_SESSIONS,
      isPastDeadline: () => true,
      organizationIds: [ORGANIZATION],
    });

    expect(readSessionsNeedingAllocation).not.toHaveBeenCalled();
    expect(enqueueSessionAllocationRecomputes).not.toHaveBeenCalled();
    expect(outcome.enqueuedEverythingSelected).toBe(false);
    expect(outcome.status).toBe(AttributionBackfillStatus.Running);
  });
});

function givenSelection(
  sessions: readonly {
    organizationId?: string;
    reason: string;
    sessionArtifactId: string;
  }[]
): void {
  readSessionsNeedingAllocation.mockResolvedValue(
    sessions.map((entry) => ({
      organizationId: entry.organizationId ?? ORGANIZATION,
      reason: entry.reason,
      sessionArtifactId: entry.sessionArtifactId,
    }))
  );
}

/** Session indexes per organization, in the order the selection returns them. */
function givenSessionsByOrganization(
  byOrganization: Readonly<Record<string, readonly number[]>>
): void {
  givenSelection(
    Object.entries(byOrganization).flatMap(([organizationId, indexes]) =>
      indexes.map((index) => ({
        organizationId,
        reason: AllocationMaterializationReason.Absent,
        sessionArtifactId: sessionId(index),
      }))
    )
  );
}

function sessionId(index: number): string {
  return `cccccccc-cccc-7ccc-8ccc-${String(index).padStart(12, "0")}`;
}

function session(index: number, reason: string) {
  return { reason, sessionArtifactId: sessionId(index) };
}
