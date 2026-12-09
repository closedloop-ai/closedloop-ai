import { withDb } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AllocationInvalidationWork } from "./allocation-invalidation-sink";

const persistSessionAllocationProjection = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-projection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session-allocation-projection")>()),
  persistSessionAllocationProjection,
}));

const readIdentitySharingSiblingIds = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-owned-usage", () => ({
  readIdentitySharingSiblingIds,
}));

const logWarn = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/log", () => ({
  log: { warn: logWarn, info: logInfo },
}));

const isAttributionEvidenceEnabledForOrganization = vi.hoisted(() => vi.fn());
const evaluateAttributionEvidenceForOrganization = vi.hoisted(() => vi.fn());
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  evaluateAttributionEvidenceForOrganization,
  isAttributionEvidenceEnabledForOrganization,
}));

const enqueueSessionAllocationRecomputes = vi.hoisted(() => vi.fn());
vi.mock("./session-allocation-recompute-queue", () => ({
  enqueueSessionAllocationRecomputes,
}));

const {
  recordAllocationInvalidation,
  recordSessionAllocationInvalidation,
  takeRecordedAllocationInvalidations,
  withSessionAllocationInvalidation,
  SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
  SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT,
} = await import("./allocation-invalidation-sink");
const {
  recomputeInvalidatedAllocations,
  recomputeRecordedAllocationInvalidations,
} = await import("./invalidate-session-allocations");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";
const OTHER_SESSION = "dddddddd-dddd-7ddd-8ddd-dddddddddddd";

const globalForPrisma = globalThis as unknown as {
  prisma: unknown;
  pool: unknown;
  signer: unknown;
};

let previousPrisma: unknown;

beforeEach(() => {
  previousPrisma = globalForPrisma.prisma;
  const client = {};
  globalForPrisma.prisma = {
    ...client,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(client),
  };
  persistSessionAllocationProjection.mockResolvedValue({
    stored: true,
    shareRows: 0,
    recipientCount: 0,
  });
  readIdentitySharingSiblingIds.mockResolvedValue([]);
  isAttributionEvidenceEnabledForOrganization.mockResolvedValue(true);
  evaluateAttributionEvidenceForOrganization.mockResolvedValue(true);
  enqueueSessionAllocationRecomputes.mockResolvedValue(1);
});

afterEach(() => {
  globalForPrisma.prisma = previousPrisma;
  vi.restoreAllMocks();
});

function projectedSessionIds(): string[] {
  const calls: { agentSessionId: string }[][] =
    persistSessionAllocationProjection.mock.calls;
  return calls.map(([input]) => input.agentSessionId);
}

function workNaming(
  sessionIds: readonly string[],
  implementationPendingSessionIds: readonly string[] = []
): AllocationInvalidationWork {
  const work: AllocationInvalidationWork = new Map();
  recordAllocationInvalidation(work, {
    organizationId: ORGANIZATION,
    sessionIds,
    implementationPendingSessionIds,
  });
  return work;
}

describe("recomputeInvalidatedAllocations", () => {
  it("recomputes the sessions the work names", async () => {
    await recomputeInvalidatedAllocations(workNaming([SESSION, OTHER_SESSION]));

    expect(projectedSessionIds()).toEqual([SESSION, OTHER_SESSION]);
  });

  it("recomputes nothing for an organization whose work names no session", async () => {
    await recomputeInvalidatedAllocations(workNaming([]));

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });
});

describe("a writer recording inside its transaction (ISS-13517)", () => {
  it("reaches the scope its request opened", async () => {
    let recorded: AllocationInvalidationWork = new Map();

    await withSessionAllocationInvalidation(async () => {
      await withDb.tx(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        });
        return Promise.resolve();
      });
      recorded = takeRecordedAllocationInvalidations();
    });

    expect([...(recorded.get(ORGANIZATION)?.sessionIds ?? [])]).toEqual([
      SESSION,
    ]);
  });

  it("is recomputed by no drain the request's scope runs", async () => {
    const projectedWhileTheScopeRan: string[][] = [];

    await withSessionAllocationInvalidation(async () => {
      await withDb.tx(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        });
        projectedWhileTheScopeRan.push(projectedSessionIds());
        return Promise.resolve();
      });
      projectedWhileTheScopeRan.push(projectedSessionIds());
    });

    expect(projectedWhileTheScopeRan).toEqual([[], []]);
    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("is recorded once when two of a request's writers named it", async () => {
    let recorded: AllocationInvalidationWork = new Map();

    await withSessionAllocationInvalidation(async () => {
      await withDb.tx(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        });
        return Promise.resolve();
      });
      await withDb.tx(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION, OTHER_SESSION],
        });
        return Promise.resolve();
      });
      recorded = takeRecordedAllocationInvalidations();
    });

    expect([...(recorded.get(ORGANIZATION)?.sessionIds ?? [])]).toEqual([
      SESSION,
      OTHER_SESSION,
    ]);
  });

  it("is recomputed by no drain, including the drain after the request threw", async () => {
    await expect(
      withSessionAllocationInvalidation(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        });
        return Promise.reject(new Error("a later step failed"));
      })
    ).rejects.toThrow("a later step failed");

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("enqueues through this module's own registration, so no writer reports a missing enqueue", async () => {
    await withSessionAllocationInvalidation(() =>
      recordSessionAllocationInvalidation({
        organizationId: ORGANIZATION,
        sessionIds: [SESSION],
      })
    );

    expect(enqueueSessionAllocationRecomputes).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
      implementationPendingSessionIds: new Set(),
    });
    expect(logWarn).not.toHaveBeenCalledWith(
      SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT,
      expect.anything()
    );
  });
});

describe("an organization whose attribution flag is off (ISS-13309)", () => {
  it("stores nothing for work a writer recorded and a run then recomputed", async () => {
    isAttributionEvidenceEnabledForOrganization.mockResolvedValue(false);

    await withSessionAllocationInvalidation(async () => {
      await withDb.tx(async () => {
        await recordSessionAllocationInvalidation({
          organizationId: ORGANIZATION,
          sessionIds: [SESSION],
        });
        return Promise.resolve();
      });
      await recomputeRecordedAllocationInvalidations();
    });

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
    expect(readIdentitySharingSiblingIds).not.toHaveBeenCalled();
  });

  it("stores nothing for work the run named directly", async () => {
    isAttributionEvidenceEnabledForOrganization.mockResolvedValue(false);

    await recomputeInvalidatedAllocations(workNaming([SESSION]));

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
  });

  it("asks the flag once for an organization holding two sessions", async () => {
    await recomputeInvalidatedAllocations(workNaming([SESSION, OTHER_SESSION]));

    expect(isAttributionEvidenceEnabledForOrganization).toHaveBeenCalledTimes(
      1
    );
  });

  it("does not ask the flag for an organization whose work names no session", async () => {
    await recomputeInvalidatedAllocations(workNaming([]));

    expect(isAttributionEvidenceEnabledForOrganization).not.toHaveBeenCalled();
  });
});

describe("a writer recording with no scope open", () => {
  it("is reported rather than silently dropped", async () => {
    await recordSessionAllocationInvalidation({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });

    expect(persistSessionAllocationProjection).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
      expect.objectContaining({
        organizationId: ORGANIZATION,
        sessionCount: 1,
      })
    );
  });
});
