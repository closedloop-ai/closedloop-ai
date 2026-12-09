import { OperationEvidenceOutcome } from "@repo/api/src/types/attribution-evidence";
import {
  OPERATION_EVIDENCE_EXTRACTOR_VERSION,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import type {
  ReceiptHolder,
  ReconciledClaim,
} from "@repo/lib/attribution/reconcile-operation-claims";
import { describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";
import { persistSessionOperationEvidence } from "./persist-operation-evidence";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

const reconcile = vi.hoisted(() => ({
  claimedReceiptIds: vi.fn((): string[] => []),
  reconcileOperationClaims: vi.fn((): ReconciledClaim[] => []),
}));
vi.mock("@repo/lib/attribution/reconcile-operation-claims", () => reconcile);

const holders = vi.hoisted(() => ({
  loadHeldElsewhere: vi.fn(
    (): Promise<Map<string, ReceiptHolder>> => Promise.resolve(new Map())
  ),
  readSessionIdentity: vi.fn(() => Promise.resolve(null)),
  settleSyncedClaimsWithRivals: vi.fn(
    (): Promise<{
      settled: ReconciledClaim[];
      touchedSessionIds: string[];
    }> => Promise.resolve({ settled: [], touchedSessionIds: [] })
  ),
}));
vi.mock("./receipt-holders", () => holders);

const ORGANIZATION_ID = "019fe000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fe111-1111-7111-8111-111111111111";
const DISPLACED_SESSION_ID = "019fe222-2222-7222-8222-222222222222";
const TOUCHED_SESSION_ID = "019fe333-3333-7333-8333-333333333333";
const RECEIPT_ID = "019fe444-4444-7444-8444-444444444444";

const snapshotFindUnique = vi.fn(() => Promise.resolve(null));
const snapshotUpsert = vi.fn(() =>
  Promise.resolve({ agentSessionId: AGENT_SESSION_ID })
);
const snapshotUpdateMany = vi.fn(() => Promise.resolve({ count: 1 }));
const artifactFindFirst = vi.fn(() => Promise.resolve(null));
const evidenceFindMany = vi.fn(() => Promise.resolve([]));
const evidenceDeleteMany = vi.fn(() => Promise.resolve({ count: 0 }));
const evidenceCreateMany = vi.fn(() => Promise.resolve({ count: 0 }));
const evidenceUpdateMany = vi.fn(() => Promise.resolve({ count: 1 }));

const tx = asUpsertTx({
  agentSessionOperationEvidenceSnapshot: {
    findUnique: snapshotFindUnique,
    upsert: snapshotUpsert,
    updateMany: snapshotUpdateMany,
  },
  artifact: { findFirst: artifactFindFirst },
  agentSessionOperationEvidence: {
    findMany: evidenceFindMany,
    deleteMany: evidenceDeleteMany,
    createMany: evidenceCreateMany,
    updateMany: evidenceUpdateMany,
  },
});

const EVIDENCE = {
  extractorVersion: OPERATION_EVIDENCE_EXTRACTOR_VERSION,
  digest: "e".repeat(64),
  coverage: {
    harness: "claude",
    evidencePathSupported: true,
    closedloopMcpCalls: 1,
    shellCallsWithOperationIds: 0,
    directApiShellCommands: 0,
    unsupportedToolNames: {},
    claimsDroppedByCap: 0,
  },
  claims: [],
};

describe("persistSessionOperationEvidence allocation invalidation (ISS-13131)", () => {
  it("names the synced session", async () => {
    await persistSessionOperationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      agentSessionId: AGENT_SESSION_ID,
      evidence: EVIDENCE,
      fresh: true,
    });

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: [AGENT_SESSION_ID],
    });
  });

  it("names the displaced holder and the settled rival alongside it", async () => {
    reconcile.reconcileOperationClaims.mockReturnValue([
      {
        claim: {
          claimKey: "claim-1",
          source: OperationClaimSource.ClosedloopMcp,
        },
        rowKey: "claim-1",
        outcome: OperationEvidenceOutcome.Committed,
        displaced: {
          receiptId: RECEIPT_ID,
          evidenceId: "019fe555-5555-7555-8555-555555555555",
          agentSessionId: DISPLACED_SESSION_ID,
          outcome: OperationEvidenceOutcome.DuplicateInLineage,
          invokedAt: null,
          sessionStartedAt: null,
          byIdentity: true,
          sameSession: false,
          session: {
            harness: "claude",
            externalSessionId: "external-displaced",
            computeTargetId: "019fe666-6666-7666-8666-666666666666",
          },
          canonical: false,
          otherOwner: true,
          tied: false,
        },
      },
    ]);
    holders.settleSyncedClaimsWithRivals.mockResolvedValue({
      settled: [],
      touchedSessionIds: [TOUCHED_SESSION_ID],
    });

    await persistSessionOperationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      agentSessionId: AGENT_SESSION_ID,
      evidence: EVIDENCE,
      fresh: true,
    });

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: [AGENT_SESSION_ID, DISPLACED_SESSION_ID, TOUCHED_SESSION_ID],
    });
  });

  it("names nothing for a slice the session's freshness gate rejected", async () => {
    await persistSessionOperationEvidence(tx, {
      organizationId: ORGANIZATION_ID,
      agentSessionId: AGENT_SESSION_ID,
      evidence: EVIDENCE,
      fresh: false,
    });

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });
});
