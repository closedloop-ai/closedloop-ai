import {
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { ATTRIBUTION_POLICY_VERSION } from "@repo/lib/attribution/classify-operation";
import { describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";
import { backfillSessionEvidence } from "./backfill-session-evidence";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

const ORGANIZATION_ID = "019fd000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fd111-1111-7111-8111-111111111111";
const OWNER_ID = "019fd222-2222-7222-8222-222222222222";
const NOW = new Date("2026-10-27T12:00:00.000Z");
const STALE_INVOKED_AT = new Date("2026-10-25T12:00:00.000Z");
const RECENT_INVOKED_AT = new Date("2026-10-27T11:00:00.000Z");

const snapshotFindFirst = vi.fn(() =>
  Promise.resolve({ agentSessionId: AGENT_SESSION_ID })
);
const artifactFindFirst = vi.fn(() =>
  Promise.resolve({ createdById: OWNER_ID })
);
const evidenceFindMany = vi.fn();
const evidenceUpdateMany = vi.fn(() => Promise.resolve({ count: 1 }));

const tx = asUpsertTx({
  agentSessionOperationEvidenceSnapshot: { findFirst: snapshotFindFirst },
  artifact: { findFirst: artifactFindFirst },
  agentSessionOperationEvidence: {
    findMany: evidenceFindMany,
    updateMany: evidenceUpdateMany,
  },
});

describe("backfillSessionEvidence allocation invalidation (ISS-13131)", () => {
  it("names the session whose stale write the run finalized", async () => {
    evidenceFindMany.mockResolvedValue([evidenceRow(STALE_INVOKED_AT)]);

    const result = await backfillSessionEvidence(
      tx,
      { organizationId: ORGANIZATION_ID, agentSessionId: AGENT_SESSION_ID },
      NOW
    );

    expect(result.finalized).toBe(1);
    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: [AGENT_SESSION_ID],
    });
  });

  it("names nothing when the run moved no evidence row", async () => {
    evidenceFindMany.mockResolvedValue([evidenceRow(RECENT_INVOKED_AT)]);

    const result = await backfillSessionEvidence(
      tx,
      { organizationId: ORGANIZATION_ID, agentSessionId: AGENT_SESSION_ID },
      NOW
    );

    expect(result.finalized).toBe(0);
    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });
});

function evidenceRow(invokedAt: Date) {
  return {
    id: "019fd333-3333-7333-8333-333333333333",
    organizationId: ORGANIZATION_ID,
    receiptId: null,
    operationKind: OperationKind.Create,
    outcome: OperationEvidenceOutcome.AwaitingReceipt,
    source: OperationSource.Shell,
    unresolvedReason: null,
    providerCallId: null,
    requestFingerprint: null,
    invokedAt,
    anchors: null,
    targetArtifactId: null,
    observedTarget: null,
    versionNumber: null,
    policyVersion: ATTRIBUTION_POLICY_VERSION,
  };
}
