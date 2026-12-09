import { randomUUID } from "node:crypto";
import {
  AgentComponentInvocationKind,
  AgentComponentInvocationSyncAckState,
  type AgentComponentInvocationSyncItem,
  type AgentComponentInvocationSyncPart,
  AgentComponentInvocationSyncRejectReason,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildItem,
  buildPart,
  EXTERNAL_SESSION_ID,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import { definitionContentDigest } from "@/app/agent-sessions/service/component-invocation-activation";
import { mapInvocationCreate } from "@/app/agent-sessions/service/component-invocation-wire-row";
import { agentComponentInvocationsService } from "@/app/agent-sessions/service/component-invocations";
import { loadAgentSessionInvocationTree } from "@/app/agent-sessions/service/session-invocation-tree-read";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const ORG_ID = randomUUID();
const DELTA = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const BASELINE = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const LEGACY = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const CONFLICT = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const PRE_DIGEST = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const SHIFTED = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
const SHIFTED_BASELINE = {
  userId: randomUUID(),
  targetId: randomUUID(),
  sessionId: randomUUID(),
};
type Owner = typeof DELTA;
const OWNERS = [
  DELTA,
  BASELINE,
  LEGACY,
  CONFLICT,
  PRE_DIGEST,
  SHIFTED,
  SHIFTED_BASELINE,
];

const SHA256_OF_ABC =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

const GENERATION_1_AT = "2026-07-22T12:00:00.000Z";
const GENERATION_2_AT = "2026-07-22T12:05:00.000Z";

const unchanged = buildItem({
  externalInvocationId: "invocation-a",
  sequence: 0,
  definitionContent: "# Code review\n\nReview the diff. Ünïcode 日本 🚀",
  invokedAt: "2026-07-22T11:59:00.123Z",
  anchor: { kind: "event", eventId: "event-a" },
  model: "claude-opus",
  inputTokens: 1200,
  outputTokens: 340,
  estimatedCost: 0.123_456,
  usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
  durationMs: 4321,
});
const changedBefore = buildItem({
  externalInvocationId: "invocation-b",
  sequence: 1,
  rawName: "before",
  definitionContent: "# Deploy\n\nShip it.",
});
const changedAfter = { ...changedBefore, rawName: "after" };
const removed = buildItem({
  externalInvocationId: "invocation-c",
  kind: AgentComponentInvocationKind.Tool,
  componentKey: "Read",
  sequence: 2,
});
const added = buildItem({
  externalInvocationId: "invocation-d",
  kind: AgentComponentInvocationKind.Tool,
  componentKey: "Edit",
  sequence: 2,
});

const generation1Items = [unchanged, changedBefore, removed];
const generation2Items = [unchanged, changedAfter, added];

const generation1Parts = [[changedBefore], [removed], [unchanged]].map(
  (items, partIndex) =>
    buildPart({
      allItems: generation1Items,
      items,
      partIndex,
      partCount: 3,
      sourceUpdatedAt: GENERATION_1_AT,
    })
);
const generation2Parts = [[unchanged, changedAfter], [added]].map(
  (items, partIndex) =>
    buildPart({
      allItems: generation2Items,
      items,
      partIndex,
      partCount: 2,
      sourceUpdatedAt: GENERATION_2_AT,
    })
);

function ingest(owner: Owner, part: AgentComponentInvocationSyncPart) {
  return agentComponentInvocationsService.ingestPart({
    organizationId: ORG_ID,
    computeTargetId: owner.targetId,
    part,
  });
}

async function ingestAll(
  owner: Owner,
  parts: readonly AgentComponentInvocationSyncPart[]
) {
  let last: Awaited<ReturnType<typeof ingest>> | undefined;
  for (const part of parts) {
    last = await ingest(owner, part);
  }
  return last;
}

function activeRows(sessionId: string) {
  return withDb(async (db) => {
    const rows = await db.agentComponentInvocation.findMany({
      where: {
        generation: { agentSessionId: sessionId, activeAt: { not: null } },
      },
      orderBy: { externalInvocationId: "asc" },
    });
    return rows.map(
      ({
        id: _id,
        generationId: _generationId,
        partId: _partId,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        ...columns
      }) => columns
    );
  });
}

function rowIds(sessionId: string) {
  return withDb(async (db) => {
    const rows = await db.agentComponentInvocation.findMany({
      where: { generation: { agentSessionId: sessionId } },
      select: { id: true, externalInvocationId: true },
    });
    return new Map(rows.map((row) => [row.externalInvocationId, row.id]));
  });
}

async function sessionTree(sessionId: string) {
  const page = await withDb((db) =>
    loadAgentSessionInvocationTree(db, { organizationId: ORG_ID, sessionId })
  );
  return page?.items.map(({ id: _id, sessionId: _sessionId, ...row }) => row);
}

async function seedOwner(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  owner: Owner
) {
  await db.user.create({
    data: {
      id: owner.userId,
      organizationId: ORG_ID,
      clerkId: `clerk_user_${owner.userId}`,
      email: `iss12781-${owner.userId}@example.test`,
    },
    select: { id: true },
  });
  await db.computeTarget.create({
    data: {
      id: owner.targetId,
      organizationId: ORG_ID,
      userId: owner.userId,
      machineName: `iss12781-${owner.targetId.slice(0, 8)}`,
      platform: "darwin",
    },
    select: { id: true },
  });
  await db.artifact.create({
    data: {
      id: owner.sessionId,
      organizationId: ORG_ID,
      type: "SESSION",
      name: "ISS-12781 session",
      slug: `iss12781-${owner.sessionId.slice(0, 8)}`,
      status: "active",
    },
    select: { id: true },
  });
  await db.sessionDetail.create({
    data: {
      organizationId: ORG_ID,
      artifactId: owner.sessionId,
      computeTargetId: owner.targetId,
      externalSessionId: EXTERNAL_SESSION_ID,
      harness: "claude",
      sessionStartedAt: new Date("2026-07-22T10:00:00Z"),
      sessionUpdatedAt: new Date("2026-07-22T12:00:00Z"),
      lastActivityAt: new Date("2026-07-22T12:00:00Z"),
    },
    select: { artifactId: true },
  });
}

describe.skipIf(!hasDatabase)(
  "ISS-12781 delta activation against real Postgres",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.create({
          data: {
            id: ORG_ID,
            clerkId: `clerk_org_${ORG_ID}`,
            name: "ISS-12781 RealDB Org",
            slug: `iss12781-${ORG_ID}`,
          },
          select: { id: true },
        });
        for (const owner of OWNERS) {
          await seedOwner(db, owner);
        }
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.sessionDetail.deleteMany({
          where: {
            computeTargetId: { in: OWNERS.map((o) => o.targetId) },
          },
        });
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.computeTarget.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.user.deleteMany({ where: { organizationId: ORG_ID } });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    it("rewrites only changed rows and leaves every reader where a full replacement would", async () => {
      const activated = {
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      };
      expect(await ingestAll(DELTA, generation1Parts)).toEqual(activated);
      const idsBefore = await rowIds(DELTA.sessionId);

      expect(await ingestAll(DELTA, generation2Parts)).toEqual(activated);
      expect(await ingestAll(BASELINE, generation2Parts)).toEqual(activated);

      const idsAfter = await rowIds(DELTA.sessionId);
      expect(idsAfter.get("invocation-a")).toBe(idsBefore.get("invocation-a"));
      expect(idsAfter.get("invocation-b")).not.toBe(
        idsBefore.get("invocation-b")
      );
      expect([...idsAfter.keys()].sort()).toEqual([
        "invocation-a",
        "invocation-b",
        "invocation-d",
      ]);

      const baselineRows = await activeRows(BASELINE.sessionId);
      expect(baselineRows).toHaveLength(3);
      expect(await activeRows(DELTA.sessionId)).toEqual(baselineRows);
      const baselineTree = await sessionTree(BASELINE.sessionId);
      expect(baselineTree).toHaveLength(3);
      expect(await sessionTree(DELTA.sessionId)).toEqual(baselineTree);

      const generations = await withDb((db) =>
        db.agentComponentInvocationGeneration.findMany({
          where: { agentSessionId: DELTA.sessionId },
          include: { parts: { orderBy: { partIndex: "asc" } } },
        })
      );
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        externalGenerationId: generation2Parts[0]?.externalGenerationId,
        sourceUpdatedAt: new Date(GENERATION_2_AT),
        expectedPartCount: 2,
      });
      expect(generations[0]?.activeAt).not.toBeNull();
      expect(
        generations[0]?.parts.map(({ partIndex, partHash, stagedItems }) => ({
          partIndex,
          partHash,
          stagedItems,
        }))
      ).toEqual(
        generation2Parts.map(({ partIndex, partHash }) => ({
          partIndex,
          partHash,
          stagedItems: null,
        }))
      );
      const detail = await withDb((db) =>
        db.sessionDetail.findUnique({
          where: { artifactId: DELTA.sessionId },
          select: { componentInvocationCount: true },
        })
      );
      expect(detail?.componentInvocationCount).toBe(3);
    });

    it("acknowledges a re-sent part of the absorbed generation without writing a row", async () => {
      const idsBefore = await rowIds(DELTA.sessionId);

      const retried = await ingest(
        DELTA,
        generation2Parts[1] as AgentComponentInvocationSyncPart
      );

      expect(retried).toEqual({
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      });
      expect(await rowIds(DELTA.sessionId)).toEqual(idsBefore);
    });

    it("completes a generation whose first part an older build staged as rows", async () => {
      const [part0, part1] = generation2Parts as [
        AgentComponentInvocationSyncPart,
        AgentComponentInvocationSyncPart,
      ];
      await withDb(async (db) => {
        const generation = await db.agentComponentInvocationGeneration.create({
          data: {
            agentSessionId: LEGACY.sessionId,
            externalGenerationId: part0.externalGenerationId,
            sourceUpdatedAt: new Date(part0.sourceUpdatedAt),
            dataRevision: part0.dataRevision,
            sourceSequence: part0.sourceSequence,
            expectedPartCount: part0.partCount,
          },
          select: { id: true },
        });
        const part = await db.agentComponentInvocationPart.create({
          data: {
            generationId: generation.id,
            partIndex: 0,
            partHash: part0.partHash,
            itemCount: part0.items.length,
            payloadBytes: new TextEncoder().encode(JSON.stringify(part0))
              .byteLength,
          },
          select: { id: true },
        });
        await db.agentComponentInvocation.createMany({
          data: part0.items.map((item: AgentComponentInvocationSyncItem) =>
            mapInvocationCreate(generation.id, part.id, item)
          ),
        });
      });

      expect(await ingest(LEGACY, part1)).toEqual({
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      });
      expect(await activeRows(LEGACY.sessionId)).toEqual(
        await activeRows(BASELINE.sessionId)
      );
    });

    it("rejects an invocation id another part of the generation already staged", async () => {
      const duplicate = { ...unchanged, sequence: 1, rawName: "duplicate" };
      const parts = [[unchanged], [duplicate]].map((items, partIndex) =>
        buildPart({
          allItems: [unchanged, duplicate],
          items,
          partIndex,
          partCount: 2,
        })
      );

      const result = await ingestAll(CONFLICT, parts);

      expect(result).toEqual({
        ok: false,
        error: AgentComponentInvocationSyncRejectReason.GenerationConflict,
      });
      const staged = await withDb((db) =>
        db.agentComponentInvocationPart.findMany({
          where: { generation: { agentSessionId: CONFLICT.sessionId } },
          select: { partIndex: true },
        })
      );
      expect(staged).toEqual([{ partIndex: 0 }]);
    });

    it("compares a row written before the digest trigger by its content", async () => {
      const activated = {
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      };
      expect(await ingestAll(PRE_DIGEST, generation1Parts)).toEqual(activated);
      await withDb.tx(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.$executeRaw`
          UPDATE agent_component_invocations SET definition_content_digest = NULL
          WHERE generation_id IN (
            SELECT id FROM agent_component_invocation_generations
            WHERE agent_session_id = ${PRE_DIGEST.sessionId}::uuid
          )`;
      });
      const idsBefore = await rowIds(PRE_DIGEST.sessionId);

      expect(await ingestAll(PRE_DIGEST, generation2Parts)).toEqual(activated);

      const idsAfter = await rowIds(PRE_DIGEST.sessionId);
      expect(idsAfter.get("invocation-a")).toBe(idsBefore.get("invocation-a"));
      expect(idsAfter.get("invocation-b")).not.toBe(
        idsBefore.get("invocation-b")
      );
      const withoutDigest = (rows: Awaited<ReturnType<typeof activeRows>>) =>
        rows.map(({ definitionContentDigest: _digest, ...row }) => row);
      expect(withoutDigest(await activeRows(PRE_DIGEST.sessionId))).toEqual(
        withoutDigest(await activeRows(BASELINE.sessionId))
      );
    });

    it("derives the digest in the trigger whenever a write names the content", async () => {
      const rows = await withDb((db) =>
        db.agentComponentInvocation.findMany({
          where: { generation: { agentSessionId: DELTA.sessionId } },
          select: {
            generationId: true,
            partId: true,
            definitionContent: true,
            definitionContentDigest: true,
          },
        })
      );
      expect(rows.map((row) => row.definitionContent === null).sort()).toEqual([
        false,
        false,
        true,
      ]);
      expect(rows.map((row) => hex(row.definitionContentDigest))).toEqual(
        rows.map((row) => hex(definitionContentDigest(row.definitionContent)))
      );

      const [row] = rows;
      if (!row) {
        throw new Error("The DELTA session holds no invocation row");
      }
      const probe = await withDb((db) =>
        db.agentComponentInvocation.create({
          data: mapInvocationCreate(
            row.generationId,
            row.partId,
            buildItem({
              externalInvocationId: "digest-probe",
              sequence: 9,
              definitionContent: "abc",
            })
          ),
          select: { id: true, definitionContentDigest: true },
        })
      );
      expect(hex(probe.definitionContentDigest)).toBe(SHA256_OF_ABC);
      const where = Prisma.sql`WHERE id = ${probe.id}::uuid`;
      const storedDigest = async () =>
        hex(
          (
            await withDb((db) =>
              db.agentComponentInvocation.findUniqueOrThrow({
                where: { id: probe.id },
                select: { definitionContentDigest: true },
              })
            )
          ).definitionContentDigest
        );

      await withDb(
        (db) =>
          db.$executeRaw`UPDATE agent_component_invocations SET definition_content = NULL ${where}`
      );
      expect(await storedDigest()).toBe("");
      await withDb(
        (db) =>
          db.$executeRaw`UPDATE agent_component_invocations SET definition_content_digest = decode('ff', 'hex') ${where}`
      );
      expect(await storedDigest()).toBe("");
      await withDb.tx(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.$executeRaw`UPDATE agent_component_invocations SET definition_content_digest = decode('ff', 'hex') ${where}`;
      });
      await withDb(
        (db) =>
          db.$executeRaw`UPDATE agent_component_invocations SET attribution_status = attribution_status ${where}`
      );
      expect(await storedDigest()).toBe("ff");
    });

    it("moves the rows a shifted generation renumbered without re-inserting them", async () => {
      const activated = {
        ok: true,
        value: { state: AgentComponentInvocationSyncAckState.Activated },
      };
      const partOf = (
        items: AgentComponentInvocationSyncItem[],
        sourceUpdatedAt: string
      ) => buildPart({ allItems: items, sourceUpdatedAt });
      expect(
        await ingest(SHIFTED, partOf(beforeShift, GENERATION_1_AT))
      ).toEqual(activated);
      const idsBefore = await rowIds(SHIFTED.sessionId);

      expect(
        await ingest(SHIFTED, partOf(afterShift, GENERATION_2_AT))
      ).toEqual(activated);
      expect(
        await ingest(SHIFTED_BASELINE, partOf(afterShift, GENERATION_2_AT))
      ).toEqual(activated);

      const idsAfter = await rowIds(SHIFTED.sessionId);
      for (const item of beforeShift) {
        expect(idsAfter.get(item.externalInvocationId)).toBe(
          idsBefore.get(item.externalInvocationId)
        );
      }
      const baselineRows = await activeRows(SHIFTED_BASELINE.sessionId);
      expect(
        baselineRows.map(({ externalInvocationId, sequence }) => ({
          externalInvocationId,
          sequence,
        }))
      ).toEqual(
        afterShift
          .map(({ externalInvocationId, sequence }) => ({
            externalInvocationId,
            sequence,
          }))
          .sort((left, right) =>
            left.externalInvocationId.localeCompare(right.externalInvocationId)
          )
      );
      expect(await activeRows(SHIFTED.sessionId)).toEqual(baselineRows);
      const baselineTree = await sessionTree(SHIFTED_BASELINE.sessionId);
      expect(baselineTree).toHaveLength(afterShift.length);
      expect(await sessionTree(SHIFTED.sessionId)).toEqual(baselineTree);
    });
  }
);

function hex(digest: Uint8Array | null): string | null {
  return digest === null ? null : Buffer.from(digest).toString("hex");
}

const beforeShift = ["first", "second", "third"].map((id, sequence) =>
  buildItem({
    externalInvocationId: `shift-${id}`,
    sequence,
    definitionContent: `# ${id}\n\nBody.`,
  })
);
const landedEarly = buildItem({
  externalInvocationId: "shift-landed",
  kind: AgentComponentInvocationKind.Tool,
  componentKey: "Read",
  sequence: 1,
});
const afterShift = [
  beforeShift[0] as AgentComponentInvocationSyncItem,
  landedEarly,
  ...beforeShift
    .slice(1)
    .map((item) => ({ ...item, sequence: item.sequence + 1 })),
];
