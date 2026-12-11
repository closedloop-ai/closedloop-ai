import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import {
  AttributionRelationshipKind,
  UsageAssociationMethod,
} from "@repo/api/src/types/attribution-evidence";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import {
  ReconciliationFailureKind,
  UnprovenUsageReason,
} from "@repo/lib/allocation/allocation-contract";
import {
  recipientsAndOperations,
  usageObservations,
} from "@repo/lib/attribution/allocation-inputs";
import {
  AT,
  event,
  evidence,
} from "@repo/lib/attribution/allocation-inputs.test-fixtures";
import { describe, expect, it } from "vitest";
import { associateFixture } from "@/__tests__/support/agent-sessions/attribution/allocation-fixture.test-db";
import { runAllocationSql } from "@/__tests__/support/agent-sessions/attribution/allocation-payload.test-db";

describe("usageObservations through the allocation", () => {
  it("makes two stored rows of one source usage a duplicate source (ISS-8035)", async () => {
    const units = usageObservations([
      event(),
      event({ externalEventId: "evt-1-copy" }),
    ]);

    const result = await runAllocationSql({
      units,
      segments: [],
      operations: [],
      workItemRecipients: new Map(),
      recipients: [],
      pricing: null,
    });

    expect(!result.ok && result.error.kind).toBe(
      ReconciliationFailureKind.DuplicateSource
    );
  });
});

describe("write-to-commit join through the allocation", () => {
  const implementation = (anchors: unknown) =>
    evidence({
      targetArtifactId: "branch-1",
      relationshipKind: AttributionRelationshipKind.Implementation,
      invokedAt: null,
      anchors,
    });

  it("proves a joined request for its branch, and a request that also wrote a document for neither", async () => {
    const units = [
      ...usageObservations([
        event({
          externalEventId: "evt-commit",
          sourceIdentity: {
            availability: TokenSourceIdentityAvailability.Available,
            scheme: "claude-message",
            sourceRecordIds: ["msg_commit"],
          },
        }),
      ]),
      ...usageObservations([
        event({
          externalEventId: "evt-both",
          sourceIdentity: {
            availability: TokenSourceIdentityAvailability.Available,
            scheme: "claude-message",
            sourceRecordIds: ["msg_both"],
          },
        }),
      ]),
    ];
    const { operations } = recipientsAndOperations([
      implementation({
        requestKeys: ["claude-message:msg_both", "claude-message:msg_commit"],
      }),
      evidence({
        receiptId: "receipt-1",
        anchors: { requestKey: "claude-message:msg_both" },
      }),
    ]);

    const { proofs, unproven } = await associateFixture({
      units,
      segments: [],
      operations,
      workItemRecipients: new Map(),
    });

    expect(new Set(proofs.map((proof) => proof.recipientKey))).toEqual(
      new Set(["branch-1"])
    );
    expect(
      proofs.every((proof) =>
        proof.sourceKey.startsWith("claude-message:msg_commit")
      )
    ).toBe(true);
    expect(new Set(unproven.map((entry) => entry.reason))).toEqual(
      new Set([UnprovenUsageReason.MultiTargetRequest])
    );
  });

  it("proves a request joined to two branches for neither, and a request joined to one for its branch", async () => {
    const units = [
      ...usageObservations([
        event({
          externalEventId: "evt-one",
          sourceIdentity: {
            availability: TokenSourceIdentityAvailability.Available,
            scheme: "claude-message",
            sourceRecordIds: ["msg_one"],
          },
        }),
      ]),
      ...usageObservations([
        event({
          externalEventId: "evt-two",
          sourceIdentity: {
            availability: TokenSourceIdentityAvailability.Available,
            scheme: "claude-message",
            sourceRecordIds: ["msg_two"],
          },
        }),
      ]),
    ];
    const { operations } = recipientsAndOperations([
      evidence({
        targetArtifactId: "branch-1",
        relationshipKind: AttributionRelationshipKind.Implementation,
        invokedAt: null,
        anchors: {
          requestKeys: ["claude-message:msg_one", "claude-message:msg_two"],
        },
      }),
      evidence({
        targetArtifactId: "branch-2",
        relationshipKind: AttributionRelationshipKind.Implementation,
        invokedAt: null,
        anchors: { requestKeys: ["claude-message:msg_two"] },
      }),
    ]);

    const { proofs, unproven } = await associateFixture({
      units,
      segments: [],
      operations,
      workItemRecipients: new Map(),
    });

    const twoBranchUnits = units.filter((unit) =>
      unit.sourceKey.startsWith("claude-message:msg_two")
    );
    expect(twoBranchUnits.length).toBeGreaterThan(0);
    expect(
      proofs.filter((proof) =>
        proof.sourceKey.startsWith("claude-message:msg_two")
      )
    ).toEqual([]);
    expect(
      unproven.filter((entry) =>
        entry.sourceKey.startsWith("claude-message:msg_two")
      )
    ).toEqual(
      twoBranchUnits.map((unit) => ({
        sourceKey: unit.sourceKey,
        reason: UnprovenUsageReason.MultiTargetRequest,
      }))
    );
    expect(
      new Set(
        proofs
          .filter((proof) =>
            proof.sourceKey.startsWith("claude-message:msg_one")
          )
          .map((proof) => proof.recipientKey)
      )
    ).toEqual(new Set(["branch-1"]));
  });

  it("puts a receipted write whose request is unknown on the agent and phase fallback", async () => {
    const { operations } = recipientsAndOperations([
      evidence({ receiptId: "receipt-nested", anchors: {} }),
    ]);
    const units = usageObservations([event()]);

    const { proofs } = await associateFixture({
      units,
      segments: [
        {
          agentId: null,
          phase: ACTIVITY_PHASE.Plan,
          startMs: AT.getTime() - 1000,
          endMs: AT.getTime() + 1000,
          workItemRef: null,
        },
      ],
      operations,
      workItemRecipients: new Map(),
    });

    expect(operations.map((operation) => operation.requestKey)).toEqual([null]);
    expect(new Set(proofs.map((proof) => proof.method))).toEqual(
      new Set([UsageAssociationMethod.AgentPhaseRun])
    );
    expect(new Set(proofs.map((proof) => proof.recipientKey))).toEqual(
      new Set(["doc-1"])
    );
  });
});
