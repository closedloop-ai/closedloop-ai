import {
  AttributionRelationshipKind,
  formatOperationId,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { CURRENT_DATA_REVISION_POLICY_PAIR } from "@repo/api/src/types/data-revision-policy-pairs";
import {
  type OperationClaim,
  OperationClaimSource,
  type SessionOperationEvidence,
} from "@repo/api/src/types/operation-claims";
import { operationClaimSchema } from "@repo/api/src/types/operation-claims-schema";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { operationClaimPages } from "@repo/lib/attribution/operation-claim-pages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  deleteReceipts,
  EVIDENCE_INVOKED,
  EVIDENCE_RESULT,
  type EvidenceFixture,
  operationEvidence,
  seedEvidenceFixture,
  updateClaim,
  writeReceipt,
} from "@/__tests__/support/agent-sessions/attribution/operation-evidence.test-helpers";
import {
  buildSessionChunk,
  type ChunkSyncContext,
  createComputeTarget,
  ingestChunk,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(
      async (evaluated: { key: string }) => {
        const { ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG } = await import(
          "@/lib/feature-flags/server-feature-flags"
        );
        return evaluated.key === ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG.key;
      }
    ),
  })
);

const EXTERNAL_SESSION_ID = "iss14508-paged-evidence";
const tracker = createCommittedTestOrganizationTracker();
const organizations: string[] = [];

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14508 operation evidence in pages",
  () => {
    afterEach(async () => {
      await deleteReceipts(organizations.splice(0));
      await tracker.cleanup();
    });

    it("ISS-14798 persists every claim beyond 100 evidence parts and retracts on the true final page", async () => {
      const setup = await seed();
      const pages = Array.from({ length: 101 }, (_, index) => [
        readClaim(setup.fixture.documentId, index),
      ]);
      for (let index = 0; index < pages.length; index += 1) {
        await ingestPart(setup.context, {
          ...part(index, pages.length, UPDATED_AT),
          chunk: { index, total: pages.length, operationEvidencePages: true },
          ...(index === 0
            ? { operationEvidence: producerPage(pages, index, "a", 0) }
            : {
                operationEvidenceContinuation: producerPage(
                  pages,
                  index,
                  "a",
                  0
                ),
              }),
        });
      }
      expect(await rowsOf(setup.context)).toHaveLength(101);
      await syncPages(
        setup.context,
        [
          [readClaim(setup.fixture.documentId, 0)],
          [readClaim(setup.fixture.documentId, 100)],
        ],
        "b",
        LATER
      );
      expect(
        (await rowsOf(setup.context)).map((row) => row.claimKey).sort()
      ).toEqual(["claude:toolu_0", "claude:toolu_100"]);
    });

    it("binds a long session's later write to its receipt, as well as an early one", async () => {
      const setup = await seed();
      const writes = Array.from({ length: 300 }, (_, i) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId)
      );
      const early = await writeReceipt(setup.fixture, {
        clientCallId: "toolu_0",
      });
      const late = await writeReceipt(setup.fixture, {
        clientCallId: "toolu_299",
      });
      const pages = operationClaimPages(writes);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages[0]?.map((claim) => claim.claimKey)).not.toContain(
        "claude:toolu_299"
      );

      await syncPages(setup.context, pages, "a");

      const rows = await rowsOf(setup.context);
      expect(rows).toHaveLength(writes.length);
      expect(rows.find((row) => row.claimKey === "claude:toolu_0")).toEqual(
        expect.objectContaining({ receiptId: early })
      );
      expect(rows.find((row) => row.claimKey === "claude:toolu_299")).toEqual(
        expect.objectContaining({
          receiptId: late,
          outcome: OperationEvidenceOutcome.Committed,
        })
      );
    });

    it("replaces on page 0, merges later pages, and retracts what a shrunk snapshot dropped", async () => {
      const setup = await seed();
      const claim = (i: number) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId);

      await syncPages(
        setup.context,
        [[claim(0), claim(1)], [claim(2), claim(3)], [claim(4)]],
        "a"
      );
      expect(keysOf(await rowsOf(setup.context))).toEqual([0, 1, 2, 3, 4]);

      await corroborate(setup.context, ["claude:toolu_3", "claude:toolu_4"]);

      const next = [[claim(0), claim(1)], [claim(3)]];
      await ingestPart(setup.context, firstPart(next, "b", LATER));
      expect(keysOf(await rowsOf(setup.context))).toEqual([0, 1, 3, 4]);

      await ingestPart(setup.context, laterPart(next, 1, "b", LATER));
      const rows = await rowsOf(setup.context);
      expect(keysOf(rows)).toEqual([0, 1, 3]);
      expect(rows.find((row) => row.claimKey === "claude:toolu_3")).toEqual(
        expect.objectContaining({ source: OperationSource.HistoricalRecord })
      );
    });

    it("never binds a later page's claim to a receipt an earlier page holds", async () => {
      const setup = await seed();
      const fingerprint = "e".repeat(64);
      const held = await writeReceipt(setup.fixture, {
        clientCallId: "toolu_0",
        requestFingerprint: fingerprint,
      });
      const pages = [
        [
          updateClaim("toolu_0", setup.fixture.documentId, {
            requestFingerprint: fingerprint,
          }),
        ],
        [
          updateClaim("toolu_9", setup.fixture.documentId, {
            requestFingerprint: fingerprint,
          }),
        ],
      ];

      await syncPages(setup.context, pages, "a");

      const rows = await rowsOf(setup.context);
      expect(rows.map((row) => [row.claimKey, row.receiptId])).toEqual([
        ["claude:toolu_0", held],
        ["claude:toolu_9", null],
      ]);
    });

    it("rewrites no row on an unchanged re-sync, and rewrites a later page whose rows are gone", async () => {
      const setup = await seed();
      const read = (i: number) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId, {
          toolName: "get-document",
          operationKind: OperationKind.Read,
        });
      const pages = [[read(0)], [read(1)], [read(2)]];
      await syncPages(setup.context, pages, "a");
      const first = await idsOf(setup.context);
      const gone = first.get("claude:toolu_2");
      expect(first.size).toBe(pages.length);

      await syncPages(setup.context, pages, "a", LATER);
      expect(await idsOf(setup.context)).toEqual(first);

      await withDb((db) =>
        db.agentSessionOperationEvidence.deleteMany({
          where: { id: gone ?? "" },
        })
      );
      await syncPages(setup.context, pages, "a", LATER_STILL);
      const healed = await idsOf(setup.context);
      expect([...healed.keys()].sort()).toEqual([...first.keys()].sort());
      expect(healed.get("claude:toolu_1")).toBe(first.get("claude:toolu_1"));
      expect(healed.get("claude:toolu_2")).not.toBe(
        first.get("claude:toolu_2")
      );
    });

    it("merges a later page that holds only implementation joins after page 0's links are synced", async () => {
      const setup = await seed();
      const join = joinClaim("feature/paged");
      const pages = [
        [
          readClaim(setup.fixture.documentId, 0),
          readClaim(setup.fixture.documentId, 1),
        ],
        [join],
      ];
      await ingestPart(setup.context, firstPart(pages, "a"));
      expect(await storedSnapshotOf(setup.context)).toEqual({
        linksSyncedDigest: "a".repeat(64),
        joinKeys: [],
      });

      await ingestPart(setup.context, laterPart(pages, 1, "a"));

      expect((await storedSnapshotOf(setup.context)).joinKeys).toEqual([
        join.claimKey,
      ]);
    });

    it("retracts the prior snapshot's rows on a last page that holds only implementation joins", async () => {
      const setup = await seed();
      const claim = (i: number) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId);
      await syncPages(setup.context, [[claim(1)], [claim(2)]], "a");
      await corroborate(setup.context, ["claude:toolu_2"]);

      const next = [
        [readClaim(setup.fixture.documentId, 0)],
        [joinClaim("feature/paged")],
      ];
      await ingestPart(setup.context, firstPart(next, "b", LATER));
      expect(keysOf(await rowsOf(setup.context))).toEqual([0, 2]);

      await ingestPart(setup.context, laterPart(next, 1, "b", LATER));
      expect(keysOf(await rowsOf(setup.context))).toEqual([0]);
    });

    it("replaces whole on a payload with no page marker, as an older Desktop sends it", async () => {
      const setup = await seed();
      const claim = (i: number) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId);
      await syncPages(setup.context, [[claim(0)], [claim(1)], [claim(2)]], "a");

      await ingestPart(setup.context, {
        ...buildSessionChunk({
          externalSessionId: EXTERNAL_SESSION_ID,
          name: "older desktop",
          eventIds: [],
        }),
        updatedAt: LATER,
        operationEvidence: snapshot([claim(5)], "b"),
      });

      expect(keysOf(await rowsOf(setup.context))).toEqual([5]);
    });

    it("ignores a later page off a later part, or for a snapshot page 0 did not store", async () => {
      const setup = await seed();
      const claim = (i: number) =>
        updateClaim(`toolu_${i}`, setup.fixture.documentId);
      const pages = [[claim(0)], [claim(1)]];
      await ingestPart(setup.context, firstPart(pages, "a"));

      const { chunk: _chunk, ...unchunked } = laterPart(pages, 1, "a");
      await ingestPart(setup.context, unchunked);
      await ingestPart(setup.context, {
        ...laterPart(pages, 1, "a"),
        chunk: { index: 0, total: 2 },
      });
      await ingestPart(setup.context, laterPart(pages, 1, "c"));

      expect(keysOf(await rowsOf(setup.context))).toEqual([0]);
    });
  }
);

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14626 a proven creation across the pages of a later snapshot",
  () => {
    afterEach(async () => {
      await deleteReceipts(organizations.splice(0));
      await tracker.cleanup();
    });

    it("page 0, which counts every later page's claims as dropped, keeps a proven creation it does not carry", async () => {
      const setup = await seed();
      const creation = await syncProvenCreation(setup);
      expect(await creationRowsOf(setup.context, creation.claimKey)).toEqual([
        provenCreationRow(creation.receipt),
      ]);
      const pages = [
        [readClaim(setup.fixture.documentId, 0)],
        [readClaim(setup.fixture.documentId, 1)],
      ];

      await ingestPart(setup.context, producerFirstPart(pages, "b"));

      expect(await claimKeysOf(setup.context)).toEqual(
        [creation.claimKey, "claude:toolu_0"].sort()
      );
    });

    it("keeps an already-bound shell creation when its claim returns on page 0 of a later multi-page snapshot", async () => {
      const setup = await seed();
      const receipt = await writeReceipt(setup.fixture, {
        clientCallId: "toolu_shell_create",
        operationKind: OperationKind.Create,
        createdArtifactId: setup.fixture.documentId,
      });
      const shell: OperationClaim = {
        claimKey: "claude:toolu_shell_create",
        providerCallId: "toolu_shell_create",
        source: OperationClaimSource.Shell,
        operationIds: [formatOperationId(receipt)],
        invokedAt: EVIDENCE_INVOKED,
        resultAt: EVIDENCE_RESULT,
      };
      await ingestPart(setup.context, {
        ...part(0, 1, UPDATED_AT),
        operationEvidence: snapshot([shell], "a"),
      });
      const bound = await shellCreationRowsOf(setup.context, shell.claimKey);
      expect(bound).toEqual([
        {
          claimKey: `${shell.claimKey}#${receipt}`,
          ...provenCreationRow(receipt),
        },
      ]);
      const pages = [[shell], [readClaim(setup.fixture.documentId, 1)]];

      await ingestPart(setup.context, producerFirstPart(pages, "b"));
      await ingestPart(setup.context, producerLaterPart(pages, 1, "b"));

      expect(await shellCreationRowsOf(setup.context, shell.claimKey)).toEqual(
        bound
      );
    });

    it("an unchanged page 0 is current although the kept creation was written for another snapshot", async () => {
      const setup = await seed();
      const creation = await syncProvenCreation(setup);
      expect(await creationRowsOf(setup.context, creation.claimKey)).toEqual([
        provenCreationRow(creation.receipt),
      ]);
      const pages = [
        [readClaim(setup.fixture.documentId, 0)],
        [readClaim(setup.fixture.documentId, 1)],
      ];
      await ingestPart(setup.context, producerFirstPart(pages, "b"));
      const before = await idsOf(setup.context);

      await ingestPart(setup.context, producerFirstPart(pages, "b"));

      expect(before.has(creation.claimKey)).toBe(true);
      expect(await idsOf(setup.context)).toEqual(before);
    });

    it("an incomplete last page keeps a proven creation no page carried, and a complete last page retracts it", async () => {
      const setup = await seed();
      const creation = await syncProvenCreation(setup);
      expect(await creationRowsOf(setup.context, creation.claimKey)).toEqual([
        provenCreationRow(creation.receipt),
      ]);
      const pages = [
        [readClaim(setup.fixture.documentId, 0)],
        [readClaim(setup.fixture.documentId, 1)],
      ];

      await ingestPart(setup.context, producerFirstPart(pages, "b", 1));
      await ingestPart(setup.context, producerLaterPart(pages, 1, "b", 1));
      expect(await claimKeysOf(setup.context)).toContain(creation.claimKey);

      await ingestPart(
        setup.context,
        producerFirstPart(pages, "c", 0, LATER_STILL)
      );
      await ingestPart(
        setup.context,
        producerLaterPart(pages, 1, "c", 0, LATER_STILL)
      );
      expect(await claimKeysOf(setup.context)).not.toContain(creation.claimKey);
    });
  }
);

const UPDATED_AT = "2026-06-10T11:00:00.000Z";
const DATA_REVISION = CURRENT_DATA_REVISION_POLICY_PAIR.attribution;
const LATER = "2026-06-10T12:00:00.000Z";
const LATER_STILL = "2026-06-10T13:00:00.000Z";

type Setup = { fixture: EvidenceFixture; context: ChunkSyncContext };

async function seed(): Promise<Setup> {
  const fixture = await seedEvidenceFixture(tracker);
  organizations.push(fixture.organizationId);
  const computeTargetId = await createComputeTarget(
    fixture.organizationId,
    fixture.userId,
    "iss14508-machine"
  );
  return {
    fixture,
    context: {
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      computeTargetId,
    },
  };
}

function snapshot(
  claims: OperationClaim[],
  digestSeed: string
): SessionOperationEvidence {
  return operationEvidence(claims, digestSeed.repeat(64));
}

function pageOf(
  pages: OperationClaim[][],
  index: number,
  digestSeed: string
): SessionOperationEvidence {
  return {
    ...snapshot(pages[index] ?? [], digestSeed),
    page: { index, total: pages.length },
  };
}

function part(
  index: number,
  total: number,
  updatedAt: string
): Record<string, unknown> {
  return {
    ...buildSessionChunk({
      externalSessionId: EXTERNAL_SESSION_ID,
      name: "paged evidence",
      eventIds: [],
      chunk: { index, total },
      dataRevision: DATA_REVISION,
    }),
    updatedAt,
  };
}

function firstPart(
  pages: OperationClaim[][],
  digestSeed: string,
  updatedAt = UPDATED_AT
): Record<string, unknown> {
  return {
    ...part(0, pages.length, updatedAt),
    operationEvidence: pageOf(pages, 0, digestSeed),
  };
}

function laterPart(
  pages: OperationClaim[][],
  index: number,
  digestSeed: string,
  updatedAt = UPDATED_AT
): Record<string, unknown> {
  return {
    ...part(index, pages.length, updatedAt),
    operationEvidenceContinuation: pageOf(pages, index, digestSeed),
  };
}

async function syncPages(
  context: ChunkSyncContext,
  pages: OperationClaim[][],
  digestSeed: string,
  updatedAt = UPDATED_AT
): Promise<void> {
  await ingestPart(context, firstPart(pages, digestSeed, updatedAt));
  for (let index = 1; index < pages.length; index++) {
    await ingestPart(context, laterPart(pages, index, digestSeed, updatedAt));
  }
}

async function idsOf(context: ChunkSyncContext): Promise<Map<string, string>> {
  const rows = await withDb((db) =>
    db.agentSessionOperationEvidence.findMany({
      where: {
        session: {
          computeTargetId: context.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      select: { id: true, claimKey: true },
    })
  );
  return new Map(rows.map((row) => [row.claimKey, row.id]));
}

async function ingestPart(
  context: ChunkSyncContext,
  payload: Record<string, unknown>
): Promise<void> {
  await ingestChunk(context, crypto.randomUUID(), payload, {
    wantsAcceptedSessionIds: true,
  });
}

async function rowsOf(context: ChunkSyncContext) {
  const agentSessionId = await sessionIdOf(context);
  return await withDb((db) =>
    db.agentSessionOperationEvidence.findMany({
      where: {
        agentSessionId,
        source: { not: OperationSource.Repository },
      },
      orderBy: { claimKey: "asc" },
      select: {
        claimKey: true,
        receiptId: true,
        outcome: true,
        source: true,
      },
    })
  );
}

function keysOf(rows: readonly { claimKey: string }[]): number[] {
  return rows
    .map((row) => Number(row.claimKey.slice("claude:toolu_".length)))
    .sort((left, right) => left - right);
}

async function corroborate(
  context: ChunkSyncContext,
  claimKeys: string[]
): Promise<void> {
  await withDb((db) =>
    db.agentSessionOperationEvidence.updateMany({
      where: {
        organizationId: context.organizationId,
        claimKey: { in: claimKeys },
        session: {
          computeTargetId: context.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      data: {
        source: OperationSource.HistoricalRecord,
        outcome: OperationEvidenceOutcome.Committed,
        operationKind: OperationKind.UpdateFields,
      },
    })
  );
}

async function sessionIdOf(context: ChunkSyncContext): Promise<string> {
  const session = await withDb((db) =>
    db.sessionDetail.findFirstOrThrow({
      where: {
        computeTargetId: context.computeTargetId,
        externalSessionId: EXTERNAL_SESSION_ID,
      },
      select: { artifactId: true },
    })
  );
  return session.artifactId;
}

const storedJoinsSchema = z.array(operationClaimSchema);

async function storedSnapshotOf(context: ChunkSyncContext) {
  const agentSessionId = await sessionIdOf(context);
  const stored = await withDb((db) =>
    db.agentSessionOperationEvidenceSnapshot.findUniqueOrThrow({
      where: { agentSessionId },
      select: { linksSyncedDigest: true, repositoryActivity: true },
    })
  );
  return {
    linksSyncedDigest: stored.linksSyncedDigest,
    joinKeys: storedJoinsSchema
      .parse(stored.repositoryActivity)
      .map((claim) => claim.claimKey),
  };
}

function readClaim(documentId: string, i: number): OperationClaim {
  return updateClaim(`toolu_${i}`, documentId, {
    toolName: "get-document",
    operationKind: OperationKind.Read,
  });
}

function joinClaim(branch: string): OperationClaim {
  return {
    claimKey: `claude:implementation:${branch}`,
    source: OperationClaimSource.ImplementationJoin,
    branch,
    requestKeys: [`req-${branch}`],
  };
}

async function syncProvenCreation(
  setup: Setup
): Promise<{ claimKey: string; receipt: string }> {
  const receipt = await writeReceipt(setup.fixture, {
    clientCallId: "toolu_create",
    operationKind: OperationKind.Create,
    createdArtifactId: setup.fixture.documentId,
  });
  const create = updateClaim("toolu_create", setup.fixture.documentId, {
    operationKind: OperationKind.Create,
    toolName: "create-document",
    operationIds: [formatOperationId(receipt)],
    primaryResultEntity: { id: setup.fixture.documentId },
  });
  await ingestPart(setup.context, {
    ...part(0, 1, UPDATED_AT),
    operationEvidence: snapshot([create], "a"),
  });
  return { claimKey: create.claimKey, receipt };
}

async function creationRowsOf(context: ChunkSyncContext, claimKey: string) {
  const agentSessionId = await sessionIdOf(context);
  return await withDb((db) =>
    db.agentSessionOperationEvidence.findMany({
      where: { agentSessionId, claimKey },
      select: { relationshipKind: true, outcome: true, receiptId: true },
    })
  );
}

function provenCreationRow(receipt: string) {
  return {
    relationshipKind: AttributionRelationshipKind.Creation,
    outcome: OperationEvidenceOutcome.Committed,
    receiptId: receipt,
  };
}

function producerPage(
  pages: OperationClaim[][],
  index: number,
  digestSeed: string,
  droppedByParse: number
): SessionOperationEvidence {
  const evidence = pageOf(pages, index, digestSeed);
  const total = pages.flat().length;
  const carried = pages.slice(0, index + 1).flat().length;
  return {
    ...evidence,
    coverage: {
      ...evidence.coverage,
      claimsDroppedByCap: droppedByParse + total - carried,
    },
  };
}

function producerFirstPart(
  pages: OperationClaim[][],
  digestSeed: string,
  droppedByParse = 0,
  updatedAt = LATER
): Record<string, unknown> {
  return {
    ...part(0, pages.length, updatedAt),
    operationEvidence: producerPage(pages, 0, digestSeed, droppedByParse),
  };
}

function producerLaterPart(
  pages: OperationClaim[][],
  index: number,
  digestSeed: string,
  droppedByParse = 0,
  updatedAt = LATER
): Record<string, unknown> {
  return {
    ...part(index, pages.length, updatedAt),
    operationEvidenceContinuation: producerPage(
      pages,
      index,
      digestSeed,
      droppedByParse
    ),
  };
}

async function claimKeysOf(context: ChunkSyncContext): Promise<string[]> {
  return (await rowsOf(context)).map((row) => row.claimKey).sort();
}

async function shellCreationRowsOf(
  context: ChunkSyncContext,
  claimKey: string
) {
  const agentSessionId = await sessionIdOf(context);
  return await withDb((db) =>
    db.agentSessionOperationEvidence.findMany({
      where: { agentSessionId, claimKey: { startsWith: `${claimKey}#` } },
      select: {
        claimKey: true,
        relationshipKind: true,
        outcome: true,
        receiptId: true,
      },
    })
  );
}
