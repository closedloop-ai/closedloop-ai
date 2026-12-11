import {
  AttributionRelationshipKind,
  UsageTokenCategory,
} from "@repo/api/src/types/attribution-evidence";
import {
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { describe, expect, it } from "vitest";
import { UsageOperationClass } from "../allocation/allocation-contract";
import { claudeTranscriptEntryUuidScheme } from "../harness/usage-dedup";
import {
  branchRecipientsByName,
  claimRequestAnchors,
  crossSessionSourceKey,
  recipientsAndOperations,
  usageObservations,
} from "./allocation-inputs";
import { AT, event, evidence } from "./allocation-inputs.test-fixtures";

describe("usageObservations", () => {
  it("emits one unit per non-zero category, keyed by the usage source identity", () => {
    expect(usageObservations([event()])).toEqual([
      expect.objectContaining({
        sourceKey: `claude-message:msg_01#${UsageTokenCategory.Input}`,
        category: UsageTokenCategory.Input,
        tokens: 100,
        atMs: AT.getTime(),
      }),
      expect.objectContaining({
        sourceKey: `claude-message:msg_01#${UsageTokenCategory.Output}`,
        tokens: 50,
      }),
    ]);
  });

  it("falls back to the event id when the source identity is unavailable", () => {
    const [unit] = usageObservations([
      event({
        externalEventId: "evt-9",
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
        },
      }),
    ]);

    expect(unit?.sourceKey).toBe(`event:evt-9#${UsageTokenCategory.Input}`);
  });
});

describe("recipientsAndOperations", () => {
  it("takes writing and implementation, never comments or reads, one recipient per artifact", () => {
    const { recipients, operations } = recipientsAndOperations([
      evidence(),
      evidence({ relationshipKind: AttributionRelationshipKind.Revision }),
      evidence({
        targetArtifactId: "branch-1",
        relationshipKind: AttributionRelationshipKind.Implementation,
        invokedAt: null,
      }),
      evidence({
        targetArtifactId: "doc-2",
        relationshipKind: AttributionRelationshipKind.CommentReview,
      }),
      evidence({
        targetArtifactId: "doc-3",
        relationshipKind: AttributionRelationshipKind.Usage,
      }),
    ]);

    expect(recipients).toEqual(["doc-1", "branch-1"]);
    expect(operations).toEqual([
      expect.objectContaining({ operationClass: UsageOperationClass.Plan }),
      expect.objectContaining({ operationClass: UsageOperationClass.Plan }),
      {
        recipientKey: "branch-1",
        operationClass: UsageOperationClass.Implementation,
        agentId: null,
        atMs: null,
        requestKey: null,
      },
    ]);
  });
});

describe("branchRecipientsByName", () => {
  it("resolves a branch name only when it names one implemented branch", () => {
    const implementation = (id: string, headRef: string) =>
      evidence({
        targetArtifactId: id,
        relationshipKind: AttributionRelationshipKind.Implementation,
        anchors: { repositoryOutput: { repository: "acme/app", headRef } },
      });

    expect(
      branchRecipientsByName([
        implementation("branch-1", "feat/x"),
        implementation("branch-2", "main"),
        implementation("branch-3", "main"),
      ])
    ).toEqual(new Map([["feat/x", "branch-1"]]));
  });
});

describe("crossSessionSourceKey (ISS-12552 AC-020)", () => {
  const claude = (externalEventId: string, uuid: string) =>
    event({
      externalEventId,
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Available,
        scheme: claudeTranscriptEntryUuidScheme,
        sourceRecordIds: [uuid],
      },
    });
  const otherScheme = event({
    externalEventId: "other-L12",
    sourceIdentity: {
      availability: TokenSourceIdentityAvailability.Available,
      scheme: "other.transcript.line",
      sourceRecordIds: ["L12"],
    },
  });

  it("keys only a Claude transcript entry uuid across sessions", () => {
    expect(crossSessionSourceKey(claude("a", "uuid-a").sourceIdentity)).toBe(
      `${claudeTranscriptEntryUuidScheme}:uuid-a`
    );
    expect(crossSessionSourceKey(otherScheme.sourceIdentity)).toBeNull();
    expect(
      crossSessionSourceKey({
        availability: TokenSourceIdentityAvailability.Unavailable,
        reason: TokenSourceIdentityUnavailableReason.MissingSourceRecordId,
      })
    ).toBeNull();
    expect(crossSessionSourceKey(null)).toBeNull();
  });
});

describe("request keys", () => {
  it("gives each unit every source record of its request, scheme-qualified", () => {
    const units = usageObservations([event()]);

    expect(units.length).toBeGreaterThan(0);
    for (const unit of units) {
      expect(unit.requestKeys).toEqual(["claude-message:msg_01"]);
    }
  });

  it("joins an operation by request only when a receipt committed it", () => {
    const anchors = { requestKey: "claude-message:msg_01" };
    const { operations } = recipientsAndOperations([
      evidence({ receiptId: "receipt-1", anchors }),
      evidence({ targetArtifactId: "doc-2", anchors }),
    ]);

    expect(operations.map((operation) => operation.requestKey)).toEqual([
      "claude-message:msg_01",
      null,
    ]);
  });
});

describe("write-to-commit join", () => {
  const implementation = (anchors: unknown) =>
    evidence({
      targetArtifactId: "branch-1",
      relationshipKind: AttributionRelationshipKind.Implementation,
      invokedAt: null,
      anchors,
    });

  it("gives a joined implementation row one operation per request and none on the fallback", () => {
    const { recipients, operations } = recipientsAndOperations([
      implementation({ requestKeys: ["req-a", "req-b"] }),
    ]);

    expect(recipients).toEqual(["branch-1"]);
    expect(operations.map((operation) => operation.requestKey)).toEqual([
      "req-a",
      "req-b",
    ]);
  });

  it("keeps a branch whose join placed no request a recipient with no operation", () => {
    const { recipients, operations } = recipientsAndOperations([
      implementation({ requestKeys: [] }),
    ]);

    expect(recipients).toEqual(["branch-1"]);
    expect(operations).toEqual([]);
  });

  it("leaves an older Desktop's row, which names no join, on the fallback", () => {
    const { operations } = recipientsAndOperations([
      implementation({ repositoryOutput: { headRef: "feat/x" } }),
    ]);

    expect(operations.map((operation) => operation.requestKey)).toEqual([null]);
  });

  it("writes a claim's candidate requests to its anchors and reads them back for a receipted write (ISS-12552)", () => {
    const anchors = claimRequestAnchors({
      candidateRequestKeys: ["codex:resp_a", "codex:resp_b"],
    });
    const { operations } = recipientsAndOperations([
      evidence({ receiptId: "receipt-nested", anchors }),
      evidence({ targetArtifactId: "doc-2", anchors }),
    ]);

    expect(anchors).toEqual({
      candidateRequestKeys: ["codex:resp_a", "codex:resp_b"],
    });
    expect(claimRequestAnchors({ requestKey: "codex:resp_a" })).toEqual({
      requestKey: "codex:resp_a",
    });
    expect(operations).toEqual([
      expect.objectContaining({
        requestKey: null,
        candidateRequestKeys: ["codex:resp_a", "codex:resp_b"],
      }),
      expect.not.objectContaining({ candidateRequestKeys: expect.anything() }),
    ]);
  });
});
