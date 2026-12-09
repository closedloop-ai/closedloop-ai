import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";
import {
  requireIndexPredicate,
  requireScanNode,
} from "../test-helpers/explain-plan";
import { settleAll } from "../test-helpers/settle-all";

const CASCADE_ROOT = "projects";

const MIN_COVERED_CONSTRAINTS = 63;

const SEEDED_ARTIFACTS = 6000;

const PROBE_TABLE = "iss8496_invalid_index_probe";
const PROBE_INDEX = "iss8496_invalid_index_probe_artifact_id_idx";

const ORG_ID = randomUUID();
const PROJECT_ID = randomUUID();
const DECOY_PROJECT_IDS: readonly string[] = Array.from({ length: 19 }, () =>
  randomUUID()
);
const ALL_PROJECT_IDS: readonly string[] = [PROJECT_ID, ...DECOY_PROJECT_IDS];

type FkRow = {
  child_table: string;
  lead_col: string;
  conname: string;
  serving_index: string | null;
};

describe.skipIf(!process.env.DATABASE_URL)(
  "project delete cascade FK indexes (integration)",
  () => {
    let ctx: EphemeralDbContext;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await seed(ctx);
    }, 300_000);

    afterAll(async () => {
      if (!ctx) {
        return;
      }
      await settleAll(
        [
          () => dropProbe(ctx),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "artifacts" WHERE "organization_id" = $1::uuid',
              ORG_ID
            ),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "projects" WHERE "id" = ANY($1::uuid[])',
              [...ALL_PROJECT_IDS]
            ),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "organizations" WHERE "id" = $1::uuid',
              ORG_ID
            ),
          () => ctx.prisma.$executeRawUnsafe("ANALYZE artifacts"),
          () => ctx.prisma.$executeRawUnsafe("ANALYZE comment_threads"),
          () => teardownEphemeralDb(ctx),
        ],
        "ISS-8496 cascade FK index suite teardown failed"
      );
    }, 300_000);

    it("indexes every foreign key that a project delete cascades through", async () => {
      const rows = await foreignKeysWithServingIndex(ctx);

      expect(rows.length).toBeGreaterThanOrEqual(MIN_COVERED_CONSTRAINTS);

      const unserved = rows.filter((row) => row.serving_index === null);
      expect(
        unserved.map((r) => `${r.child_table}(${r.lead_col}) [${r.conname}]`)
      ).toEqual([]);
    });

    it("serves the artifacts project_id cascade from a project_id-leading index", async () => {
      const rows = await foreignKeysWithServingIndex(ctx);
      const artifactsFk = rows.find(
        (row) =>
          row.child_table === "artifacts" && row.lead_col === "project_id"
      );

      expect(artifactsFk).toBeDefined();
      expect(artifactsFk?.serving_index).toBe("artifacts_project_id_idx");
    });

    it("reaches referential actions more than one cascade hop past artifacts", async () => {
      const rows = await foreignKeysWithServingIndex(ctx);
      const byName = (name: string) => rows.find((r) => r.conname === name);

      expect(byName("delivery_points_pull_request_detail_id_fkey")).toEqual(
        expect.objectContaining({
          child_table: "delivery_points",
          lead_col: "pull_request_detail_id",
          serving_index: "delivery_points_pull_request_detail_id_idx",
        })
      );
      expect(
        byName("github_comment_thread_projections_branch_artifact_id_fkey")
      ).toEqual(
        expect.objectContaining({
          child_table: "github_comment_thread_projections",
          lead_col: "branch_artifact_id",
          serving_index:
            "github_comment_thread_projections_branch_artifact_id_idx",
        })
      );
      expect(byName("fk_aci_part")).toEqual(
        expect.objectContaining({
          child_table: "agent_component_invocations",
          lead_col: "part_id",
          serving_index: "agent_component_invocations_part_id_idx",
        })
      );
    });

    it("does not count an INVALID concurrent index as serving a cascade FK", async () => {
      await dropProbe(ctx);
      try {
        await createInvalidIndexProbe(ctx);

        const state = await ctx.prisma.$queryRawUnsafe<
          { indisvalid: boolean }[]
        >(
          `SELECT i.indisvalid
             FROM pg_index i
            WHERE i.indexrelid = $1::regclass`,
          PROBE_INDEX
        );
        expect(state).toEqual([{ indisvalid: false }]);

        const rows = await foreignKeysWithServingIndex(ctx);
        const probeFk = rows.find((r) => r.child_table === PROBE_TABLE);

        expect(probeFk?.lead_col).toBe("artifact_id");
        expect(probeFk?.serving_index).toBeNull();
      } finally {
        await dropProbe(ctx);
      }
    });

    it("plans the artifacts cascade lookup as an index scan, not a table scan", async () => {
      const plan = await explain(
        ctx,
        'SELECT 1 FROM "artifacts" WHERE "project_id" = $1::uuid FOR KEY SHARE',
        PROJECT_ID
      );
      expect(requireScanNode(plan, "artifacts")).not.toContain("Seq Scan");
      expect(requireIndexPredicate(plan, "artifacts")).toContain("project_id");
      expect(plan).toContain("artifacts_project_id_idx");
    });
  }
);

function foreignKeysWithServingIndex(
  ctx: EphemeralDbContext
): Promise<FkRow[]> {
  return ctx.prisma.$queryRawUnsafe<FkRow[]>(
    `WITH RECURSIVE deleted AS (
       SELECT $1::regclass AS reloid
       UNION
       SELECT c.conrelid
         FROM deleted d
         JOIN pg_constraint c
           ON c.confrelid = d.reloid
          AND c.contype = 'f'
          AND c.confdeltype = 'c'
     ),
     fks AS (
       SELECT
         c.conname::text AS conname,
         c.conrelid::regclass::text AS child_table,
         (SELECT a.attname::text
            FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = c.conkey[1]) AS lead_col,
         c.conrelid AS child_oid,
         c.conkey AS fk_attnums
       FROM pg_constraint c
       WHERE c.contype = 'f'
         AND c.confrelid IN (SELECT reloid FROM deleted)
     )
     SELECT
       f.conname,
       f.child_table,
       f.lead_col,
       (SELECT i.indexrelid::regclass::text
          FROM pg_index i
         WHERE i.indrelid = f.child_oid
           AND i.indpred IS NULL
           AND i.indisvalid
           AND i.indkey[0] = ANY (f.fk_attnums)
         ORDER BY i.indexrelid::regclass::text
         LIMIT 1) AS serving_index
     FROM fks f
     ORDER BY f.child_table, f.lead_col`,
    CASCADE_ROOT
  );
}

async function createInvalidIndexProbe(ctx: EphemeralDbContext): Promise<void> {
  await ctx.prisma.$executeRawUnsafe(
    `CREATE TABLE "${PROBE_TABLE}" (
       id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
       artifact_id uuid NOT NULL
         REFERENCES "artifacts"(id) ON DELETE CASCADE
     )`
  );
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "${PROBE_TABLE}" (artifact_id)
     SELECT id FROM "artifacts" WHERE "project_id" = $1::uuid LIMIT 1`,
    PROJECT_ID
  );
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "${PROBE_TABLE}" (artifact_id)
     SELECT artifact_id FROM "${PROBE_TABLE}" LIMIT 1`
  );
  try {
    await ctx.prisma.$executeRawUnsafe(
      `CREATE UNIQUE INDEX CONCURRENTLY "${PROBE_INDEX}"
         ON "${PROBE_TABLE}"("artifact_id")`
    );
  } catch {}
}

function dropProbe(ctx: EphemeralDbContext): Promise<number> {
  return ctx.prisma.$executeRawUnsafe(
    `DROP TABLE IF EXISTS "${PROBE_TABLE}" CASCADE`
  );
}

async function explain(
  ctx: EphemeralDbContext,
  sql: string,
  ...params: unknown[]
): Promise<string> {
  const rows = await ctx.prisma.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (COSTS OFF) ${sql}`,
    ...params
  );
  return rows.map((r) => Object.values(r)[0]).join("\n");
}

async function seed(ctx: EphemeralDbContext): Promise<void> {
  await ctx.prisma.organization.createMany({
    data: [
      {
        id: ORG_ID,
        clerkId: `iss8496-${ORG_ID}`,
        name: `iss8496-${ORG_ID}`,
        slug: `iss8496-${ORG_ID}`,
      },
    ],
  });
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "projects" (id, organization_id, name, slug, created_by_id, updated_at)
     SELECT p, $2::uuid, 'iss8496 ' || p::text, 'iss8496-' || p::text, $3::uuid, now()
     FROM unnest($1::uuid[]) AS p`,
    [...ALL_PROJECT_IDS],
    ORG_ID,
    ctx.userId
  );
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "artifacts"
       (id, organization_id, project_id, type, name, slug, status, created_at, updated_at)
     SELECT gen_random_uuid(), $1::uuid,
            ($2::uuid[])[1 + (g % array_length($2::uuid[], 1))],
            'DOCUMENT'::"ArtifactType",
            'iss8496 ' || g::text, 'iss8496-' || g::text, 'TODO', now(), now()
     FROM generate_series(1, $3::int) AS g`,
    ORG_ID,
    [...ALL_PROJECT_IDS],
    SEEDED_ARTIFACTS
  );
  await ctx.prisma.$executeRawUnsafe("ANALYZE artifacts");
}
