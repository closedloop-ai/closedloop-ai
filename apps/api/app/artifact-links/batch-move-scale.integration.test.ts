import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { LinkType } from "@repo/api/src/types/artifact";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { IssueStatus } from "@repo/api/src/types/document";
import { ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { countPrismaStatements } from "@/__tests__/support/documents/prisma-statement-counter.test-db";
import {
  apiKeyRouteRequest,
  countReceipts,
  createReceiptRouteHarness,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { createTestProject } from "@/__tests__/utils/db-helpers";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);

import { POST as batchMove } from "@/app/artifact-links/batch-move/route";
import { DOWNSTREAM_MAX_DEPTH } from "@/app/artifact-links/batch-move-selection";

const LOGGED_PRISMA_ERROR = z.object({ error: z.object({ code: z.string() }) });

const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14191 batch move at the shared limit",
  () => {
    describe("nested chain", () => {
      const chain = Array.from(
        { length: BATCH_MUTATION_ENTITY_LIMIT + DOWNSTREAM_MAX_DEPTH },
        () => randomUUID()
      );
      let world: World;

      beforeAll(async () => {
        world = await harness.seedWorld();
        await seedChains(world.organizationId, world.projectId, [chain]);
      });

      afterAll(async () => {
        await deleteSeededRows(world.organizationId);
        await harness.cleanup();
      });

      it("moves a chain holding 500 nested selected ids once, with one root, and reports the measured cost", async () => {
        const selection = chain.slice(0, BATCH_MUTATION_ENTITY_LIMIT);

        const measured = await measureMove(world, "nested-chain", selection);

        expect(measured.status).toBe(200);
        expect(measured.movedRootIds).toEqual([chain[0]]);
        expect(measured.movedToTarget).toBe(chain.length);
        expect(measured.receipts).toBe(chain.length);
      });
    });
  }
);

type World = Awaited<ReturnType<typeof harness.seedWorld>>;

async function measureMove(world: World, shape: string, selection: string[]) {
  const targetProjectId = await createTestProject(
    world.organizationId,
    world.userId
  );
  const errorLog = vi.spyOn(log, "error");
  let loggedErrorCodes: string[] = [];
  const { counter, restore } = countPrismaStatements();
  counter.enabled = true;
  const started = performance.now();
  let status = 0;
  let body: { data?: { movedRootIds?: string[] }; code?: string } = {};
  try {
    const response = await batchMove(
      apiKeyRouteRequest("POST", "/artifact-links/batch-move", {
        artifactId: selection[0],
        additionalArtifactIds: selection.slice(1),
        targetProjectId,
        includeDownstream: true,
      }),
      receiptRouteParams({})
    );
    status = response.status;
    body = await response.json();
  } finally {
    counter.enabled = false;
    restore();
    loggedErrorCodes = errorLog.mock.calls.flatMap(([, meta]) => {
      const parsed = LOGGED_PRISMA_ERROR.safeParse(meta);
      return parsed.success ? [parsed.data.error.code] : [];
    });
    errorLog.mockRestore();
  }
  const requestMs = performance.now() - started;
  const report = {
    shape,
    selected: selection.length,
    chainDepth: DOWNSTREAM_MAX_DEPTH,
    status,
    errorCode: body.code ?? null,
    loggedErrorCodes,
    statements: counter.count,
    requestMs,
    note: "requestMs bounds the route transaction and its row-lock hold; Prisma's interactive-transaction default is 5000 ms",
  };
  if (process.env.BATCH_MOVE_SCALE_REPORT) {
    await writeFile(
      `${process.env.BATCH_MOVE_SCALE_REPORT}.${shape}.json`,
      JSON.stringify(report, null, 2)
    );
  }
  console.info(JSON.stringify(report));

  const movedToTarget = await withDb((db) =>
    db.artifact.count({
      where: {
        organizationId: world.organizationId,
        projectId: targetProjectId,
      },
    })
  );
  return {
    status,
    movedRootIds: body.data?.movedRootIds,
    movedToTarget,
    receipts: await countReceipts(world.organizationId),
  };
}

async function seedChains(
  organizationId: string,
  projectId: string,
  chains: readonly string[][]
) {
  const artifactIds = chains.flat();
  const sourceIds = chains.flatMap((chain) => chain.slice(0, -1));
  const targetIds = chains.flatMap((chain) => chain.slice(1));
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO "artifacts"
        ("id", "organization_id", "project_id", "type", "name", "status", "updated_at")
      SELECT seeded.id, ${organizationId}::uuid, ${projectId}::uuid,
        ${ArtifactType.DOCUMENT}::"ArtifactType", seeded.id::text,
        ${IssueStatus.InProgress}, now()
      FROM unnest(${artifactIds}::uuid[]) AS seeded(id)
    `)
  );
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO "artifact_links"
        ("id", "organization_id", "source_id", "target_id", "link_type")
      SELECT gen_random_uuid(), ${organizationId}::uuid, link.source_id,
        link.target_id, ${LinkType.Produces}::"LinkType"
      FROM unnest(${sourceIds}::uuid[], ${targetIds}::uuid[])
        WITH ORDINALITY AS link(source_id, target_id, position)
      ORDER BY link.position
    `)
  );
}

async function deleteSeededRows(organizationId: string) {
  await withDb((db) =>
    db.$executeRaw(
      Prisma.sql`DELETE FROM "artifact_links" WHERE "organization_id" = ${organizationId}::uuid`
    )
  );
  await withDb((db) =>
    db.$executeRaw(
      Prisma.sql`DELETE FROM "artifact_operation_receipts" WHERE "organization_id" = ${organizationId}::uuid`
    )
  );
  await withDb((db) =>
    db.$executeRaw(
      Prisma.sql`DELETE FROM "artifacts" WHERE "organization_id" = ${organizationId}::uuid`
    )
  );
}
