import { randomUUID } from "node:crypto";
import {
  AttributionRelationshipKind,
  formatOperationId,
  OperationEvidenceOutcome,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationClaim } from "@repo/api/src/types/operation-claims";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteReceipts,
  evidenceRows,
  operationEvidence,
  ownerSession,
  seedEvidenceFixture,
  syncClaims,
  updateClaim,
  writeReceipt,
} from "@/__tests__/support/agent-sessions/attribution/operation-evidence.test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { evaluateServerFeatureFlagForOrganization } from "@/lib/feature-flags/server-feature-flag-evaluation";
import { ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import {
  recordSessionAllocationInvalidation,
  SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
} from "./allocation-invalidation-sink";
import { backfillArchivedCreations } from "./attribution-backfill";
import { creationAttributionReport } from "./creation-attribution-report";
import { persistSessionOperationEvidence } from "./persist-operation-evidence";
import { readRetainedCreationClaims } from "./retained-creation-claims";
import { enqueueSessionAllocationRecomputes } from "./session-allocation-recompute-queue";
import { applySessionEvidenceLinks } from "./session-evidence-links";

vi.mock("./retained-creation-claims");
vi.mock("./allocation-invalidation-sink", async (original) => {
  const actual =
    await original<typeof import("./allocation-invalidation-sink")>();
  return {
    ...actual,
    recordSessionAllocationInvalidation: vi.fn(
      actual.recordSessionAllocationInvalidation
    ),
  };
});
vi.mock("./session-allocation-recompute-queue", async (original) => {
  const actual =
    await original<typeof import("./session-allocation-recompute-queue")>();
  return {
    ...actual,
    enqueueSessionAllocationRecomputes: vi.fn(
      actual.enqueueSessionAllocationRecomputes
    ),
  };
});
vi.mock("./session-evidence-links", async (original) => {
  const actual = await original<typeof import("./session-evidence-links")>();
  return {
    ...actual,
    applySessionEvidenceLinks: vi.fn(actual.applySessionEvidenceLinks),
  };
});
vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (original) => ({
    ...(await original<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(
      async (flag: { key: string }) =>
        flag.key === ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG.key
    ),
  })
);
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
describe.skipIf(!keys().DATABASE_URL)("ISS-14626 archive replay", () => {
  afterEach(async () => {
    await deleteReceipts(orgs.splice(0));
    await tracker.cleanup();
  });
  it("AC-2 AC-3 AC-4 AC-5 recovers only a proven creation, preserves a newer snapshot and counts an unmatched receipt as a miss, and on its own", async () => {
    const f = await seedEvidenceFixture(tracker);
    orgs.push(f.organizationId);
    const scope = {
      organizationId: f.organizationId,
      agentSessionId: f.sessionId,
    };
    const create = async (id: string): Promise<OperationClaim> => {
      const receipt = await writeReceipt(f, {
        clientCallId: id,
        operationKind: OperationKind.Create,
        createdArtifactId: f.documentId,
      });
      return updateClaim(id, f.documentId, {
        operationKind: OperationKind.Create,
        toolName: "create-document",
        operationIds: [formatOperationId(receipt)],
        primaryResultEntity: { id: f.documentId },
      });
    };
    const proven = await create("proven");
    const contradictory = {
      ...(await create("conflict")),
      operationIds: [formatOperationId(randomUUID())],
    };
    const read = updateClaim("later", f.documentId, {
      operationKind: OperationKind.Read,
    });
    await syncClaims(f.sessionId, f.organizationId, [read], "d".repeat(64));
    const before = await evidenceRows(f.sessionId);
    vi.mocked(readRetainedCreationClaims).mockResolvedValue([
      proven,
      contradictory,
      read,
    ]);
    expect(
      await backfillArchivedCreations(f.organizationId, f.sessionId)
    ).toEqual({ archivedCreateClaims: 3, recovered: 1 });
    expect(
      await backfillArchivedCreations(f.organizationId, f.sessionId)
    ).toEqual({ archivedCreateClaims: 3, recovered: 0 });
    expect(await evidenceRows(f.sessionId)).toEqual(
      expect.arrayContaining([
        ...before,
        expect.objectContaining({
          claimKey: proven.claimKey,
          relationshipKind: AttributionRelationshipKind.Creation,
          targetArtifactId: f.documentId,
        }),
      ])
    );
    expect(await creationAttributionReport(f.organizationId)).toMatchObject({
      committedCreates: 2,
      verifiedSessionCreates: 1,
      unmatchedReceipts: 1,
      visibleRelatedSession: 1,
      missingRelatedSession: 1,
    });
    const fallback = operationEvidence([read], "f".repeat(64));
    await withDb.tx((tx) =>
      persistSessionOperationEvidence(tx, {
        ...scope,
        fresh: true,
        evidence: {
          ...fallback,
          coverage: { ...fallback.coverage, claimsDroppedByCap: 1 },
        },
      })
    );
    expect(
      (await evidenceRows(f.sessionId)).map((row) => row.claimKey).sort()
    ).toEqual([read.claimKey, proven.claimKey].sort());
    await syncClaims(f.sessionId, f.organizationId, [read], "a".repeat(64));
    expect(
      (await evidenceRows(f.sessionId)).map((row) => row.claimKey)
    ).toEqual([read.claimKey]);
  });

  it("refuses an organization whose attribution-evidence-policy is off, before reading the archive or writing evidence", async () => {
    const f = await seedEvidenceFixture(tracker);
    orgs.push(f.organizationId);
    vi.mocked(readRetainedCreationClaims).mockResolvedValue([
      (await provenCreate(f, "toolu_off"))(),
    ]);
    vi.mocked(readRetainedCreationClaims).mockClear();
    const flag = vi.mocked(evaluateServerFeatureFlagForOrganization);
    const flagOn = flag.getMockImplementation();
    flag.mockResolvedValue(false);

    try {
      await expect(
        backfillArchivedCreations(f.organizationId, f.sessionId)
      ).rejects.toThrow(
        `attribution-evidence-policy is off for organization ${f.organizationId}`
      );
    } finally {
      if (flagOn) {
        flag.mockImplementation(flagOn);
      }
    }
    expect(vi.mocked(readRetainedCreationClaims)).not.toHaveBeenCalled();
    expect(await evidenceRows(f.sessionId)).toEqual([]);
    expect(await queuedFor([f.sessionId])).toEqual([]);
  });

  it("queues the recompute only for a committed replay: a failure inside its transaction leaves neither the recovery nor the queue row", async () => {
    const f = await seedEvidenceFixture(tracker);
    orgs.push(f.organizationId);
    const proven = (await provenCreate(f, "toolu_create"))();
    vi.mocked(readRetainedCreationClaims).mockResolvedValue([proven]);
    const failure = new Error("fails after the replay wrote");
    vi.mocked(applySessionEvidenceLinks).mockRejectedValueOnce(failure);

    await expect(
      backfillArchivedCreations(f.organizationId, f.sessionId)
    ).rejects.toBe(failure);
    expect(await queuedFor([f.sessionId])).toEqual([]);
    expect(
      (await evidenceRows(f.sessionId)).map((row) => row.claimKey)
    ).not.toContain(proven.claimKey);

    expect(
      await backfillArchivedCreations(f.organizationId, f.sessionId)
    ).toEqual({ archivedCreateClaims: 1, recovered: 1 });
    expect(await queuedFor([f.sessionId])).toEqual([f.sessionId]);
  });

  it("settles a waiting rival claimant inside the replay's scope: the rival's release is recorded, both sessions queue, and nothing is logged unscoped", async () => {
    const f = await seedEvidenceFixture(tracker);
    orgs.push(f.organizationId);
    const fork = await ownerSession(f, "fork");
    await syncClaims(fork, f.organizationId, [
      updateClaim("toolu_shared_create", f.documentId, {
        operationKind: OperationKind.Create,
        toolName: "create-document",
        primaryResultEntity: { id: f.documentId },
        invokedAt: "2026-10-16T12:30:00.000Z",
        resultAt: "2026-10-16T12:30:05.000Z",
      }),
    ]);
    expect(
      (await evidenceRows(fork)).map((row) => [row.receiptId, row.outcome])
    ).toEqual([[null, OperationEvidenceOutcome.AwaitingReceipt]]);
    const proven = (await provenCreate(f, "toolu_shared_create"))();
    vi.mocked(readRetainedCreationClaims).mockResolvedValue([proven]);
    vi.mocked(recordSessionAllocationInvalidation).mockClear();
    vi.mocked(enqueueSessionAllocationRecomputes).mockClear();
    const warn = vi.spyOn(log, "warn");

    try {
      expect(
        await backfillArchivedCreations(f.organizationId, f.sessionId)
      ).toEqual({ archivedCreateClaims: 1, recovered: 1 });
      expect(warn).not.toHaveBeenCalledWith(
        SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
        expect.anything()
      );
    } finally {
      warn.mockRestore();
    }
    expect(
      (await evidenceRows(fork)).map((row) => [row.receiptId, row.outcome])
    ).toEqual([[null, OperationEvidenceOutcome.DuplicateInLineage]]);
    expect(vi.mocked(recordSessionAllocationInvalidation)).toHaveBeenCalledWith(
      { organizationId: f.organizationId, sessionIds: [fork] }
    );
    expect(
      vi
        .mocked(enqueueSessionAllocationRecomputes)
        .mock.calls.map(([input]) => [
          input.organizationId,
          [...input.sessionIds].sort(),
        ])
    ).toEqual([[f.organizationId, [f.sessionId, fork].sort()]]);
    expect(await queuedFor([f.sessionId, fork])).toEqual(
      [f.sessionId, fork].sort()
    );
  });

  it("records the replay's affected sessions, the displaced holder included, into its scope with no unscoped invalidation", async () => {
    const f = await seedEvidenceFixture(tracker);
    orgs.push(f.organizationId);
    const fork = await ownerSession(f, "fork");
    const shared = await provenCreate(f, "toolu_held_create");
    await syncClaims(fork, f.organizationId, [
      shared({
        invokedAt: "2026-10-16T12:30:00.000Z",
        resultAt: "2026-10-16T12:30:05.000Z",
      }),
    ]);
    expect(
      (await evidenceRows(fork)).map((row) => row.receiptId !== null)
    ).toEqual([true]);
    vi.mocked(readRetainedCreationClaims).mockResolvedValue([shared()]);
    const warn = vi.spyOn(log, "warn");

    try {
      await backfillArchivedCreations(f.organizationId, f.sessionId);
      expect(warn).not.toHaveBeenCalledWith(
        SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT,
        expect.anything()
      );
    } finally {
      warn.mockRestore();
    }
    expect((await evidenceRows(fork)).map((row) => row.receiptId)).toEqual([
      null,
    ]);
    expect(await queuedFor([f.sessionId, fork])).toEqual(
      [f.sessionId, fork].sort()
    );
  });
});

async function provenCreate(
  f: Awaited<ReturnType<typeof seedEvidenceFixture>>,
  callId: string
): Promise<(overrides?: Parameters<typeof updateClaim>[2]) => OperationClaim> {
  const receipt = await writeReceipt(f, {
    clientCallId: callId,
    operationKind: OperationKind.Create,
    createdArtifactId: f.documentId,
  });
  return (overrides) =>
    updateClaim(callId, f.documentId, {
      operationKind: OperationKind.Create,
      toolName: "create-document",
      operationIds: [formatOperationId(receipt)],
      primaryResultEntity: { id: f.documentId },
      ...overrides,
    });
}

async function queuedFor(sessionIds: string[]): Promise<string[]> {
  const rows = await withDb((db) =>
    db.sessionAllocationRecomputeRequest.findMany({
      where: { sessionArtifactId: { in: sessionIds } },
      select: { sessionArtifactId: true },
    })
  );
  return rows.map((row) => row.sessionArtifactId).sort();
}
