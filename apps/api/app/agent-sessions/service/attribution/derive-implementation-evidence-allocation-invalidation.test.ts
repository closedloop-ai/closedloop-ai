import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";
import { deriveImplementationEvidence } from "./derive-implementation-evidence";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

const ORGANIZATION_ID = "019fb000-0000-7000-8000-000000000000";
const BRANCH_ID = "019fb111-1111-7111-8111-111111111111";
const EXISTING_SESSION_IDS = [
  "019fb222-2222-7222-8222-222222222222",
  "019fb333-3333-7333-8333-333333333333",
];
const LINKED_SESSION_ID = "019fb444-4444-7444-8444-444444444444";

const STORED_DIGEST = "stored";

const order: string[] = [];
const queryRaw = vi.fn();
const deleteMany = vi.fn(() => {
  order.push("deleteMany");
  return Promise.resolve({ count: 0 });
});
const createMany = vi.fn(() => Promise.resolve({ count: 0 }));

const tx = asUpsertTx({
  $queryRaw: queryRaw,
  agentSessionOperationEvidence: { deleteMany, createMany },
});

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  recordSessionAllocationInvalidation.mockImplementation(() => {
    order.push("invalidate");
  });
});

describe("deriveImplementationEvidence allocation invalidation (ISS-13131)", () => {
  it("names the holders of the discarded evidence and the sessions it derives", async () => {
    queryRaw
      .mockResolvedValueOnce([branchWriteRow(LINKED_SESSION_ID)])
      .mockResolvedValueOnce([{ digest: "derived" }]);

    await deriveImplementationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      branchIds: [BRANCH_ID],
    });

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: [...EXISTING_SESSION_IDS, LINKED_SESSION_ID],
    });
    expect(order).toEqual(["deleteMany", "invalidate"]);
  });

  it("names nothing when the derived rows read back as the rows it deleted (ISS-13922)", async () => {
    queryRaw
      .mockResolvedValueOnce([branchWriteRow(LINKED_SESSION_ID)])
      .mockResolvedValueOnce([{ digest: STORED_DIGEST }]);

    await deriveImplementationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      branchIds: [BRANCH_ID],
    });

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });

  it("names the holders when the branch scope derives no row at all", async () => {
    queryRaw.mockResolvedValue([branchWriteRow(null)]);

    await deriveImplementationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      branchIds: [BRANCH_ID],
    });

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: EXISTING_SESSION_IDS,
    });
    expect(createMany).not.toHaveBeenCalled();
  });

  it("names nothing when the scope holds neither evidence nor a branch write", async () => {
    queryRaw.mockResolvedValue([]);

    await deriveImplementationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      branchIds: [BRANCH_ID],
    });

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

function branchWriteRow(sourceId: string | null) {
  const linked = sourceId !== null;
  return {
    existingCount: EXISTING_SESSION_IDS.length,
    existingSessionIds: [...EXISTING_SESSION_IDS],
    existingDigest: STORED_DIGEST,
    sourceId,
    targetId: linked ? BRANCH_ID : null,
    branchParticipation: linked ? BranchParticipationKind.Wrote : null,
    metadata: null,
    repositoryFullName: linked ? "closed-loop/closedloop-ai" : null,
    branchName: linked ? "iss-13131-invalidation" : null,
    producerIds: [],
    repositoryActivity: null,
    sessionRepository: null,
  };
}
