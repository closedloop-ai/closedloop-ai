import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as InvalidateSessionAllocations from "./invalidate-session-allocations";
import type * as RecomputeQueue from "./session-allocation-recompute-queue";

const persistSessionAllocationProjection = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-projection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session-allocation-projection")>()),
  persistSessionAllocationProjection,
}));

const readIdentitySharingSiblingIds = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds,
}));

const recomputeSessionsWithSiblings = vi.hoisted(() => vi.fn());
vi.mock("./invalidate-session-allocations", async (importOriginal) => ({
  ...(await importOriginal<typeof InvalidateSessionAllocations>()),
  recomputeSessionsWithSiblings,
}));

const evaluateAttributionEvidenceForOrganization = vi.hoisted(() => vi.fn());
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  evaluateAttributionEvidenceForOrganization,
  isAttributionEvidenceEnabledForOrganization: vi.fn(),
}));

const logWarn = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/log", () => ({
  log: { warn: logWarn, info: logInfo },
}));

const queue = vi.hoisted(() => ({
  abandonSessionAllocationRecompute: vi.fn(),
  claimDueSessionAllocationRecomputes: vi.fn(),
  countClaimableSessionAllocationRecomputes: vi.fn(() => Promise.resolve(0)),
  enqueueSessionAllocationRecomputes: vi.fn(),
  parkTimedOutSessionAllocationRecomputes: vi.fn(),
  readSessionAllocationRecomputeGenerations: vi.fn(),
  releaseSessionAllocationRecomputeClaims: vi.fn(),
  rescheduleSessionAllocationRecompute: vi.fn(),
  settleSessionAllocationRecompute: vi.fn(),
}));
vi.mock("./session-allocation-recompute-queue", async (importOriginal) => ({
  ...(await importOriginal<typeof RecomputeQueue>()),
  ...queue,
}));

const { AllocationProjectionSkip } = await import(
  "./session-allocation-projection"
);
const {
  SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
  SessionAllocationRecomputeErrorCode,
  SessionAllocationRecomputeSettlement,
  sessionAllocationRecomputeBackoffMs,
} = await import("./session-allocation-recompute-queue");
const {
  drainDueSessionAllocationRecomputes,
  SESSION_ALLOCATION_DRAIN_WIDTH,
  SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT,
  SESSION_ALLOCATION_RECOMPUTE_REQUEUED_EVENT,
  SessionAllocationDrainStop,
  SessionAllocationRecomputeOutcome,
} = await import("./session-allocation-recompute-drain");
const { SessionAllocationTimeoutPhase } = await import(
  "./session-allocation-sql"
);
const actualInvalidation = await vi.importActual<
  typeof InvalidateSessionAllocations
>("./invalidate-session-allocations");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";
const OTHER_SESSION = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";
const THIRD_SESSION = "ffffffff-ffff-7fff-8fff-ffffffffffff";
const SIBLING = "eeeeeeee-eeee-7eee-8eee-eeeeeeeeeeee";
const OBSERVED_GENERATIONS: ReadonlyMap<string, number> = new Map([
  [SIBLING, 3],
]);

type Claim = RecomputeQueue.SessionAllocationRecomputeClaim;

function claimOf(agentSessionId: string, overrides: Partial<Claim> = {}) {
  return {
    agentSessionId,
    organizationId: ORGANIZATION,
    requestId: "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb",
    implementationPending: false,
    attempts: 1,
    claimGeneration: 7,
    alone: false,
    ...overrides,
  };
}

function queueHolding(...batches: Claim[][]): void {
  for (const batch of batches) {
    queue.claimDueSessionAllocationRecomputes.mockResolvedValueOnce({
      claims: batch,
      abandoned: [],
    });
  }
  queue.claimDueSessionAllocationRecomputes.mockResolvedValue({
    claims: [],
    abandoned: [],
  });
}

function projected(): { agentSessionId: string; pending: boolean }[] {
  const calls: { agentSessionId: string; implementationPending: boolean }[][] =
    persistSessionAllocationProjection.mock.calls;
  return calls.map(([input]) => ({
    agentSessionId: input.agentSessionId,
    pending: input.implementationPending,
  }));
}

const PER_SESSION_BUDGET_MS = 240_000;

function drainWithoutDeadline() {
  return drainDueSessionAllocationRecomputes({
    deadline: Number.POSITIVE_INFINITY,
    perSessionBudgetMs: PER_SESSION_BUDGET_MS,
  });
}

beforeEach(() => {
  recomputeSessionsWithSiblings.mockImplementation(
    actualInvalidation.recomputeSessionsWithSiblings
  );
  persistSessionAllocationProjection.mockResolvedValue({
    stored: true,
    firstAllocation: true,
    shareRows: 1,
    recipientCount: 1,
  });
  readIdentitySharingSiblingIds.mockResolvedValue([]);
  evaluateAttributionEvidenceForOrganization.mockResolvedValue(true);
  queue.settleSessionAllocationRecompute.mockResolvedValue(
    SessionAllocationRecomputeSettlement.Settled
  );
  queue.abandonSessionAllocationRecompute.mockResolvedValue(
    SessionAllocationRecomputeSettlement.Settled
  );
  queue.rescheduleSessionAllocationRecompute.mockResolvedValue(
    SessionAllocationRecomputeSettlement.Settled
  );
  queue.releaseSessionAllocationRecomputeClaims.mockResolvedValue(0);
  queue.enqueueSessionAllocationRecomputes.mockResolvedValue(1);
  queue.parkTimedOutSessionAllocationRecomputes.mockResolvedValue(0);
  queue.readSessionAllocationRecomputeGenerations.mockResolvedValue(
    OBSERVED_GENERATIONS
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("drainDueSessionAllocationRecomputes (AC-3)", () => {
  it("recomputes every request it can claim, batch after batch", async () => {
    queueHolding(
      [claimOf(SESSION), claimOf(OTHER_SESSION)],
      [claimOf(THIRD_SESSION)]
    );

    const summary = await drainWithoutDeadline();

    expect(projected().map((entry) => entry.agentSessionId)).toEqual([
      SESSION,
      OTHER_SESSION,
      THIRD_SESSION,
    ]);
    expect(summary).toMatchObject({
      [SessionAllocationRecomputeOutcome.Recomputed]: 3,
      stoppedBy: SessionAllocationDrainStop.QueueEmpty,
    });
    expect(queue.settleSessionAllocationRecompute).toHaveBeenCalledTimes(3);
  });

  it("runs a batch at the fanout width and never wider", async () => {
    readIdentitySharingSiblingIds.mockResolvedValue([]);
    let inFlight = 0;
    let peak = 0;
    persistSessionAllocationProjection.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);

      await Promise.resolve();
      await Promise.resolve();
      inFlight -= 1;
      return { stored: true, shareRows: 1, recipientCount: 1 };
    });
    const claims = Array.from(
      { length: SESSION_ALLOCATION_DRAIN_WIDTH * 2 },
      (_unused, index) => claimOf(`session-${index}`)
    );
    queueHolding(claims);

    const summary = await drainWithoutDeadline();

    expect(peak).toBe(SESSION_ALLOCATION_DRAIN_WIDTH);
    expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(
      claims.length
    );
    expect(inFlight).toBe(0);
  });

  it("releases the claims its deadline left queued behind a full width", async () => {
    const clock = { now: 0 };
    const deadline = 10;

    const started = Array.from(
      { length: SESSION_ALLOCATION_DRAIN_WIDTH },
      (_u, i) => claimOf(`session-${i}`)
    );
    const queued = claimOf(THIRD_SESSION);
    queueHolding([...started, queued]);
    persistSessionAllocationProjection.mockImplementation(() => {
      clock.now = deadline;
      return Promise.resolve({ stored: true, shareRows: 1, recipientCount: 1 });
    });

    const summary = await drainDueSessionAllocationRecomputes({
      deadline,
      now: () => clock.now,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    expect(queue.releaseSessionAllocationRecomputeClaims).toHaveBeenCalledWith(
      [queued],
      new Date(clock.now)
    );
    expect(queue.claimDueSessionAllocationRecomputes).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({
      [SessionAllocationRecomputeOutcome.Recomputed]:
        SESSION_ALLOCATION_DRAIN_WIDTH,

      released: 1,
      stoppedBy: SessionAllocationDrainStop.RunDeadline,
    });
  });

  it("stops starting claims after a settle throws and releases only the unstarted ones", async () => {
    const claims = Array.from(
      { length: SESSION_ALLOCATION_DRAIN_WIDTH * 2 },
      (_unused, index) => claimOf(`session-${index}`)
    );
    queueHolding(claims);
    persistSessionAllocationProjection.mockResolvedValue({
      stored: true,
      shareRows: 1,
      recipientCount: 1,
    });
    queue.settleSessionAllocationRecompute.mockRejectedValue(
      new Error("settle failed")
    );

    await expect(drainWithoutDeadline()).rejects.toThrow("settle failed");

    const released = queue.releaseSessionAllocationRecomputeClaims.mock
      .calls[0]?.[0] as Claim[];
    expect(released).toEqual(claims.slice(SESSION_ALLOCATION_DRAIN_WIDTH));
    expect(persistSessionAllocationProjection).toHaveBeenCalledTimes(
      SESSION_ALLOCATION_DRAIN_WIDTH
    );
  });

  it("keeps a lane's siblings inside the fanout width", async () => {
    projectSiblingsThroughTheDrainLimiter();
    let inFlight = 0;
    let peak = 0;
    persistSessionAllocationProjection.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight -= 1;
      return { stored: true, shareRows: 1, recipientCount: 1 };
    });
    queueHolding(
      Array.from(
        { length: SESSION_ALLOCATION_DRAIN_WIDTH * 2 },
        (_unused, index) => claimOf(`session-${index}`)
      )
    );

    await drainWithoutDeadline();

    expect(peak).toBe(SESSION_ALLOCATION_DRAIN_WIDTH);
  });

  it("keeps an alone claim's projection inside the fanout width beside claims with siblings", async () => {
    projectSiblingsThroughTheDrainLimiter();
    let inFlight = 0;
    let peak = 0;
    persistSessionAllocationProjection.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      for (let yielded = 0; yielded < 6; yielded += 1) {
        await Promise.resolve();
      }
      inFlight -= 1;
      return { stored: true, shareRows: 1, recipientCount: 1 };
    });
    queueHolding(
      Array.from(
        { length: SESSION_ALLOCATION_DRAIN_WIDTH * 2 },
        (_unused, index) =>
          claimOf(`session-${index}`, { alone: index % 2 === 0 })
      )
    );

    const summary = await drainWithoutDeadline();

    expect(peak).toBe(SESSION_ALLOCATION_DRAIN_WIDTH);
    expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(
      SESSION_ALLOCATION_DRAIN_WIDTH * 2
    );
  });

  it("reports a request the claim abandoned after its last drain died, with a warn event", async () => {
    const dead = claimOf(SESSION, {
      attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
    });
    queue.claimDueSessionAllocationRecomputes
      .mockResolvedValueOnce({ claims: [], abandoned: [dead] })
      .mockResolvedValue({ claims: [], abandoned: [] });

    const summary = await drainWithoutDeadline();

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT,
      {
        level: "warn",
        status: "warn",
        organizationId: ORGANIZATION,
        agentSessionId: SESSION,
        attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
        lastErrorCode: SessionAllocationRecomputeErrorCode.ClaimExpired,
      }
    );
    expect(summary[SessionAllocationRecomputeOutcome.Abandoned]).toBe(1);
  });

  it("drops a request whose organization the flag now excludes, projecting nothing", async () => {
    evaluateAttributionEvidenceForOrganization.mockResolvedValue(false);
    queueHolding([claimOf(SESSION)]);

    const summary = await drainWithoutDeadline();

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
    expect(queue.settleSessionAllocationRecompute).toHaveBeenCalledWith(
      claimOf(SESSION),
      expect.any(Date)
    );
    expect(summary[SessionAllocationRecomputeOutcome.Gated]).toBe(1);
  });
});

describe("a failed recompute (AC-5)", () => {
  it.each([
    {
      failure: "a projection that threw",
      arrange: () =>
        persistSessionAllocationProjection.mockResolvedValue({
          stored: false,
          skip: AllocationProjectionSkip.Failed,
        }),
      errorCode: SessionAllocationRecomputeErrorCode.ProjectionFailed,
      trailing: [undefined],
    },
    {
      failure: "an unavailable flag answer",
      arrange: () =>
        evaluateAttributionEvidenceForOrganization.mockResolvedValue(null),
      errorCode: SessionAllocationRecomputeErrorCode.GateUnavailable,
      trailing: [],
    },
  ])(
    "is rescheduled after $failure",
    async ({ arrange, errorCode, trailing }) => {
      arrange();
      const claim = claimOf(SESSION, { attempts: 1 });
      queueHolding([claim]);

      const summary = await drainWithoutDeadline();

      expect(queue.rescheduleSessionAllocationRecompute).toHaveBeenCalledWith(
        claim,
        errorCode,
        expect.any(Date),
        ...trailing
      );
      expect(queue.settleSessionAllocationRecompute).not.toHaveBeenCalled();
      expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
    }
  );

  /**
   * ISS-14393: a refusal is PARKED, under a code chosen from its kind. It used
   * to settle as `Recomputed`, which deleted the request while the session
   * still had no allocation — so the next fleet selection returned it, the
   * drain refused it again, and AC-4's convergence premise ("an enqueued
   * session holds a request, so the next selection does not return it") never
   * held for a refusing session. The old expectations on this case and the one
   * below ARE that defect; they are rewritten, not repaired.
   */
  it.each([
    {
      kind: ReconciliationFailureKind.DuplicateSource,
      errorCode: SessionAllocationRecomputeErrorCode.NotReconciled,
      named: "a generic refusal",
    },
    {
      kind: ReconciliationFailureKind.AmbiguousSource,
      errorCode: SessionAllocationRecomputeErrorCode.AmbiguousSource,
      named: "an ambiguous-source tie",
    },
  ])(
    "parks $named rather than settling it as recomputed",
    async ({ kind, errorCode }) => {
      persistSessionAllocationProjection.mockResolvedValue({
        stored: false,
        skip: AllocationProjectionSkip.NotReconciled,
        reconciliationFailureKind: kind,
      });
      const claim = claimOf(SESSION);
      queueHolding([claim]);

      const summary = await drainWithoutDeadline();

      expect(queue.rescheduleSessionAllocationRecompute).toHaveBeenCalledWith(
        claim,
        errorCode,
        expect.any(Date),
        undefined
      );
      expect(queue.settleSessionAllocationRecompute).not.toHaveBeenCalled();
      // Not progress: nothing was stored, so counting it as recomputed is what
      // deleted the request and reopened the loop.
      expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(0);
    }
  );

  it("is rescheduled, not abandoned, on an unavailable flag answer at the attempt limit", async () => {
    evaluateAttributionEvidenceForOrganization.mockResolvedValue(null);
    const claim = claimOf(SESSION, {
      attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
    });
    queueHolding([claim]);

    const summary = await drainWithoutDeadline();

    expect(queue.rescheduleSessionAllocationRecompute).toHaveBeenCalledWith(
      claim,
      SessionAllocationRecomputeErrorCode.GateUnavailable,
      expect.any(Date)
    );
    expect(queue.abandonSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(queue.settleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
    expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
  });

  it("is abandoned at the attempt limit, with a warn event", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
    const claim = claimOf(SESSION, {
      attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
    });
    queueHolding([claim]);

    const summary = await drainWithoutDeadline();

    expect(queue.rescheduleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(queue.abandonSessionAllocationRecompute).toHaveBeenCalledWith(
      claim,
      expect.any(Date)
    );
    expect(queue.settleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT,
      {
        level: "warn",
        status: "warn",
        organizationId: ORGANIZATION,
        agentSessionId: SESSION,
        attempts: 10,
        lastErrorCode: SessionAllocationRecomputeErrorCode.ProjectionFailed,
      }
    );
    expect(summary[SessionAllocationRecomputeOutcome.Abandoned]).toBe(1);
  });

  it("pins the event name the Datadog monitor keys on", () => {
    expect(SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT).toBe(
      "session_allocation_recompute_abandoned"
    );
  });

  it("reports a request parked before its abandonment as parked, not as a fence, with no warn event", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
    });
    queue.abandonSessionAllocationRecompute.mockResolvedValue(
      SessionAllocationRecomputeSettlement.Parked
    );
    queueHolding([
      claimOf(SESSION, { attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS }),
    ]);

    const summary = await drainWithoutDeadline();

    expect(logWarn).not.toHaveBeenCalled();
    expect(summary[SessionAllocationRecomputeOutcome.Parked]).toBe(1);
    expect(summary[SessionAllocationRecomputeOutcome.StaleClaim]).toBe(0);
  });

  it("parks a claimed session whose allocation timed out, even at the attempt limit", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
      timedOut: true,
      timeoutPhase: SessionAllocationTimeoutPhase.BeforeStatement,
    });
    const claim = claimOf(SESSION, {
      attempts: SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
    });
    queueHolding([claim]);

    const summary = await drainWithoutDeadline();

    expect(queue.rescheduleSessionAllocationRecompute).toHaveBeenCalledWith(
      claim,
      SessionAllocationRecomputeErrorCode.StatementTimeout,
      expect.any(Date),
      SessionAllocationTimeoutPhase.BeforeStatement
    );
    expect(queue.abandonSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(queue.settleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
    expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
  });

  it("requeues a timed-out session the run cut short rather than parking it", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
      timedOut: true,
    });
    const claim = claimOf(SESSION);
    queueHolding([claim]);

    const summary = await drainDueSessionAllocationRecomputes({
      deadline: 5000,
      now: () => 0,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    expect(queue.releaseSessionAllocationRecomputeClaims).toHaveBeenCalledWith(
      [claim],
      new Date(0)
    );
    expect(logInfo).toHaveBeenCalledWith(
      SESSION_ALLOCATION_RECOMPUTE_REQUEUED_EVENT,
      expect.objectContaining({
        organizationId: ORGANIZATION,
        agentSessionId: SESSION,
      })
    );
    expect(queue.rescheduleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(queue.abandonSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(summary[SessionAllocationRecomputeOutcome.Requeued]).toBe(1);
    expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(0);
  });

  it("releases a claim whose clock read lost its lock, rather than parking it", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.Failed,
      clockLocked: true,
    });
    const claim = claimOf(SESSION);
    queueHolding([claim]);

    const summary = await drainWithoutDeadline();

    expect(queue.releaseSessionAllocationRecomputeClaims).toHaveBeenCalledWith(
      [claim],
      expect.any(Date)
    );
    expect(logInfo).toHaveBeenCalledWith(
      SESSION_ALLOCATION_RECOMPUTE_REQUEUED_EVENT,
      expect.objectContaining({
        agentSessionId: SESSION,
        errorCode: SessionAllocationRecomputeErrorCode.ClockLockTimeout,
      })
    );

    expect(queue.parkTimedOutSessionAllocationRecomputes).toHaveBeenCalledWith({
      observedGenerations: OBSERVED_GENERATIONS,
      organizationId: ORGANIZATION,
      sessionIds: [],
      timeoutPhases: expect.any(Map),
    });
    expect(queue.rescheduleSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(queue.abandonSessionAllocationRecompute).not.toHaveBeenCalled();
    expect(summary[SessionAllocationRecomputeOutcome.Requeued]).toBe(1);

    expect(summary.failedOrganizations).toBe(0);
  });

  it("keeps a refusal out of the stored counts and names its reason", async () => {
    persistSessionAllocationProjection.mockResolvedValue({
      stored: false,
      skip: AllocationProjectionSkip.NotReconciled,
      reconciliationFailureKind: ReconciliationFailureKind.DuplicateSource,
    });
    queueHolding([claimOf(SESSION)]);

    const summary = await drainWithoutDeadline();

    expect(summary.projected.firstAllocation).toBe(0);
    expect(summary.projected.refreshed).toBe(0);
    expect(
      summary.projected.skipped[AllocationProjectionSkip.NotReconciled]
    ).toBe(1);
    // The claim is parked, not recomputed: the skip counter and the outcome
    // now agree that nothing was stored.
    expect(summary[SessionAllocationRecomputeOutcome.Recomputed]).toBe(0);
    expect(summary[SessionAllocationRecomputeOutcome.Rescheduled]).toBe(1);
  });

  it("bounds every projection's statements by the session's own budget", async () => {
    queueHolding([claimOf(SESSION)]);
    const now = 1_000_000;
    const deadline = Date.UTC(2026, 10, 11, 16, 0);

    await drainDueSessionAllocationRecomputes({
      deadline,
      now: () => now,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    const deadlines: { statementDeadline?: number }[][] =
      persistSessionAllocationProjection.mock.calls;
    expect(deadlines.map(([input]) => input.statementDeadline)).toEqual([
      now + PER_SESSION_BUDGET_MS,
    ]);
  });

  it("bounds the statement by the run's deadline when the run ends first", async () => {
    queueHolding([claimOf(SESSION)]);
    const now = 1_000_000;
    const deadline = now + 5000;

    await drainDueSessionAllocationRecomputes({
      deadline,
      now: () => now,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    const deadlines: { statementDeadline?: number }[][] =
      persistSessionAllocationProjection.mock.calls;
    expect(deadlines.map(([input]) => input.statementDeadline)).toEqual([
      deadline,
    ]);
  });

  it("reports the total and the slowest recompute time across its claims", async () => {
    let clock = 0;
    const recomputeMs = new Map([
      [SESSION, 300],
      [OTHER_SESSION, 700],
    ]);
    persistSessionAllocationProjection.mockImplementation(
      (input: { agentSessionId: string }) => {
        clock += recomputeMs.get(input.agentSessionId) ?? 0;
        return Promise.resolve({
          stored: true,
          firstAllocation: true,
          shareRows: 1,
          recipientCount: 1,
        });
      }
    );

    queueHolding([claimOf(SESSION)], [claimOf(OTHER_SESSION, { alone: true })]);

    const summary = await drainDueSessionAllocationRecomputes({
      deadline: Number.POSITIVE_INFINITY,
      now: () => clock,
      perSessionBudgetMs: PER_SESSION_BUDGET_MS,
    });

    expect(summary).toMatchObject({
      recomputeElapsedMs: 1000,
      slowestRecomputeElapsedMs: 700,
      slowestRecomputeOrganizationId: claimOf(OTHER_SESSION).organizationId,
      slowestRecomputeAgentSessionId: OTHER_SESSION,
    });
  });

  it("backs off exponentially from two minutes, capped at an hour", () => {
    expect(
      [1, 2, 3, 6, 10].map((attempts) =>
        sessionAllocationRecomputeBackoffMs(attempts)
      )
    ).toEqual([120_000, 240_000, 480_000, 3_600_000, 3_600_000]);
  });
});

function projectSiblingsThroughTheDrainLimiter(): void {
  recomputeSessionsWithSiblings.mockImplementation(
    async (
      input: Parameters<
        typeof actualInvalidation.recomputeSessionsWithSiblings
      >[0]
    ) => {
      const { limiter } = input;
      if (!limiter) {
        throw new Error("the drain passed no limiter");
      }
      await Promise.all(
        [SIBLING, THIRD_SESSION].map((agentSessionId) =>
          limiter(() =>
            persistSessionAllocationProjection({
              organizationId: input.organizationId,
              agentSessionId,
              implementationPending: false,
            })
          )
        )
      );
      return await actualInvalidation.recomputeSessionsWithSiblings(input);
    }
  );
}
