import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";
import type { BindableReceipt } from "@/lib/operation-receipts/receipt-binding-update";
import {
  applyClaimantResolution,
  type SettledClaimant,
} from "./receipt-holders";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

const ORGANIZATION_ID = "019fc000-0000-7000-8000-000000000000";
const DUPLICATE_SESSION_ID = "019fc111-1111-7111-8111-111111111111";
const HOLDER_SESSION_ID = "019fc222-2222-7222-8222-222222222222";

const updateMany = vi.fn(() => Promise.resolve({ count: 1 }));
const snapshotUpdateMany = vi.fn(() => Promise.resolve({ count: 1 }));

const tx = asUpsertTx({
  agentSessionOperationEvidence: { updateMany },
  agentSessionOperationEvidenceSnapshot: { updateMany: snapshotUpdateMany },
});

const RECEIPT: BindableReceipt = {
  id: "019fc333-3333-7333-8333-333333333333",
  operationKind: OperationKind.CreateVersion,
  outcome: OperationReceiptOutcome.Committed,
  targetArtifactId: "019fc444-4444-7444-8444-444444444444",
  createdArtifactId: null,
  committedAt: new Date("2026-10-27T00:00:00.000Z"),
  changedFields: ["content"],
  versionNumber: 2,
  contentDigestBefore: "before",
  contentDigestAfter: "after",
};

describe("applyClaimantResolution allocation invalidation (ISS-13131)", () => {
  it("names both the session that gave the receipt up and the one that took it", async () => {
    await applyClaimantResolution(tx, ORGANIZATION_ID, RECEIPT, {
      holder: claimant(
        HOLDER_SESSION_ID,
        "019fc555-5555-7555-8555-555555555555"
      ),
      duplicates: [
        claimant(DUPLICATE_SESSION_ID, "019fc666-6666-7666-8666-666666666666"),
      ],
      contested: [],
    });

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      sessionIds: [DUPLICATE_SESSION_ID, HOLDER_SESSION_ID],
    });
  });

  it("names nothing when the resolution rewrote no stored row", async () => {
    const self: SettledClaimant = {
      ...claimant(HOLDER_SESSION_ID, "019fc777-7777-7777-8777-777777777777"),
      evidenceId: null,
    };

    await applyClaimantResolution(tx, ORGANIZATION_ID, RECEIPT, {
      holder: self,
      duplicates: [],
      contested: [],
    });

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });
});

function claimant(agentSessionId: string, evidenceId: string): SettledClaimant {
  return {
    evidenceId,
    agentSessionId,
    session: {
      harness: "claude",
      externalSessionId: `external-${agentSessionId}`,
      computeTargetId: "019fc888-8888-7888-8888-888888888888",
    },
    invokedAt: new Date("2026-10-26T00:00:00.000Z"),
    sessionStartedAt: new Date("2026-10-25T00:00:00.000Z"),
    byIdentity: true,
    heldReceipt: false,
  };
}
