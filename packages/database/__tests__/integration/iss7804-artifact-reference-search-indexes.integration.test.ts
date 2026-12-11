import { randomUUID } from "node:crypto";
import {
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  REFERENCE_TARGET_SEARCH_ORDER_BY,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";
import {
  requireIndexPredicate,
  requireNonEmptyPlan,
  requireScanNode,
} from "../test-helpers/explain-plan";
import { settleAll } from "../test-helpers/settle-all";

const ARTIFACTS_TABLE = "artifacts";
const ORG_UPDATED_INDEX = "artifacts_org_updated_id_idx";
const ORG_TYPE_UPDATED_INDEX = "artifacts_org_type_updated_id_idx";
const ORG_ID = randomUUID();

const DECOY_ORG_IDS: readonly string[] = Array.from({ length: 11 }, () =>
  randomUUID()
);
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...DECOY_ORG_IDS];

const TOTAL_ARTIFACTS = 60_000;

const PAGE = REFERENCE_SEARCH_DEFAULT_LIMIT + 1;

type TargetRow = { id: string; slug: string | null; name: string };

type Comparison = {
  sql: string;
  withIndexes: TargetRow[];
  withoutIndexes: TargetRow[];
};

type RawQueryClient = {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
};

describe.skipIf(!process.env.DATABASE_URL)(
  "artifacts reference-search indexes (integration)",
  () => {
    let ctx: EphemeralDbContext;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await seedArtifacts(ctx);
    }, 300_000);

    afterAll(async () => {
      if (!ctx) {
        return;
      }
      await settleAll(
        [
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "artifacts" WHERE "organization_id" = ANY($1::uuid[])',
              [...ALL_ORG_IDS]
            ),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])',
              [...ALL_ORG_IDS]
            ),
          () => ctx.prisma.$executeRawUnsafe(`ANALYZE ${ARTIFACTS_TABLE}`),
          () => teardownEphemeralDb(ctx),
        ],
        "artifacts reference-search index suite teardown failed"
      );
    }, 300_000);

    it("migration 20260827130000 built (organization_id, updated_at DESC, id)", async () => {
      const def = await indexDef(ctx, ORG_UPDATED_INDEX);

      expect(def).toContain("(organization_id, updated_at DESC, id)");
      expect(def).not.toContain("UNIQUE");
    });

    it("migration 20260827130100 built (organization_id, type, updated_at DESC, id)", async () => {
      const def = await indexDef(ctx, ORG_TYPE_UPDATED_INDEX);

      expect(def).toContain("(organization_id, type, updated_at DESC, id)");
      expect(def).not.toContain("subtype");
      expect(def).not.toContain("UNIQUE");
    });

    it("plans the ARTIFACT-sourced search as an ordered index scan with no sort", async () => {
      const plan = await explain(
        ctx,
        SOURCE_SQL[ReferenceTargetSource.Artifact]
      );

      expect(plan).toContain(ORG_UPDATED_INDEX);
      expect(plan).not.toContain("Sort Method");
      expect(requireIndexPredicate(plan, ARTIFACTS_TABLE)).toContain(
        "organization_id"
      );
      expect(requireScanNode(plan, ARTIFACTS_TABLE)).toContain("Index Scan");
    });

    it("plans the single-source search through the type-leading index with no sort", async () => {
      const plan = await explain(
        ctx,
        SOURCE_SQL[ReferenceTargetSource.Session]
      );

      expect(plan).toContain(ORG_TYPE_UPDATED_INDEX);
      expect(plan).not.toContain("Sort Method");
      const indexCond = requireIndexPredicate(plan, ARTIFACTS_TABLE);
      expect(indexCond).toContain("organization_id");
      expect(indexCond).toContain("type");
    });

    it("plans the subtype-narrowed search through the type-leading index with no sort", async () => {
      const plan = await explain(ctx, SOURCE_SQL[ReferenceTargetSource.Issue]);

      expect(plan).toContain(ORG_TYPE_UPDATED_INDEX);
      expect(plan).not.toContain("Sort Method");
      expect(requireIndexPredicate(plan, ARTIFACTS_TABLE)).toContain("type");
    });

    it("plans the multi-source OR search as an ordered scan rather than a BitmapOr and sort", async () => {
      const plan = await explain(ctx, MULTI_SOURCE_SQL);

      expect(plan).toContain(ORG_UPDATED_INDEX);
      expect(plan).not.toContain("BitmapOr");
      expect(plan).not.toContain("Sort Method");
    });

    it("returns identical rows with and without both indexes", async () => {
      const { comparisons, unindexedPlan } = await compareWithAndWithout(
        ctx,
        EQUIVALENCE_SQL
      );

      expect(unindexedPlan).toContain("Seq Scan");
      expect(unindexedPlan).not.toContain(ORG_UPDATED_INDEX);
      expect(unindexedPlan).not.toContain(ORG_TYPE_UPDATED_INDEX);

      expect(comparisons).toHaveLength(EQUIVALENCE_SQL.length);
      for (const { sql, withIndexes, withoutIndexes } of comparisons) {
        expect(withIndexes.length, sql).toBeGreaterThan(0);
        expect(withIndexes, sql).toEqual(withoutIndexes);
      }
    });
  }
);

const SELECT_PREFIX =
  'SELECT "public"."artifacts"."id", "public"."artifacts"."slug", "public"."artifacts"."name" FROM "public"."artifacts" WHERE ';

const ORDER_BY_COLUMN: Readonly<Record<string, string>> = {
  updatedAt: "updated_at",
  id: "id",
};

const ORDER_SUFFIX = ` ORDER BY ${REFERENCE_TARGET_SEARCH_ORDER_BY.map(orderEntryToSql).join(", ")} LIMIT ${PAGE} OFFSET 0`;

const ARTIFACT_SOURCE_SQL = `${SELECT_PREFIX}"public"."artifacts"."organization_id" = $1::uuid${ORDER_SUFFIX}`;

const SESSION_SOURCE_SQL = `${SELECT_PREFIX}("public"."artifacts"."organization_id" = $1::uuid AND "public"."artifacts"."type" = CAST('SESSION'::text AS "ArtifactType"))${ORDER_SUFFIX}`;

const BRANCH_SOURCE_SQL = `${SELECT_PREFIX}("public"."artifacts"."organization_id" = $1::uuid AND "public"."artifacts"."type" = CAST('BRANCH'::text AS "ArtifactType"))${ORDER_SUFFIX}`;

const ISSUE_SOURCE_SQL = `${SELECT_PREFIX}("public"."artifacts"."organization_id" = $1::uuid AND "public"."artifacts"."type" = CAST('DOCUMENT'::text AS "ArtifactType") AND "public"."artifacts"."subtype" IN (CAST('FEATURE'::text AS "ArtifactSubtype"), CAST('ISSUE'::text AS "ArtifactSubtype")))${ORDER_SUFFIX}`;

const MULTI_SOURCE_SQL = `${SELECT_PREFIX}("public"."artifacts"."organization_id" = $1::uuid AND ("public"."artifacts"."type" = CAST('SESSION'::text AS "ArtifactType") OR ("public"."artifacts"."type" = CAST('DOCUMENT'::text AS "ArtifactType") AND "public"."artifacts"."subtype" IN (CAST('FEATURE'::text AS "ArtifactSubtype"), CAST('ISSUE'::text AS "ArtifactSubtype")))))${ORDER_SUFFIX}`;

const TYPED_TEXT_SQL = `${SELECT_PREFIX}("public"."artifacts"."organization_id" = $1::uuid AND ("public"."artifacts"."slug" ILIKE '%iss7804-1%' OR "public"."artifacts"."name" ILIKE '%iss7804-1%'))${ORDER_SUFFIX}`;

const SOURCE_SQL: Record<ReferenceTargetSource, string> = {
  [ReferenceTargetSource.Artifact]: ARTIFACT_SOURCE_SQL,
  [ReferenceTargetSource.Session]: SESSION_SOURCE_SQL,
  [ReferenceTargetSource.Branch]: BRANCH_SOURCE_SQL,
  [ReferenceTargetSource.Issue]: ISSUE_SOURCE_SQL,
};

const EQUIVALENCE_SQL: readonly string[] = [
  ...Object.values(SOURCE_SQL),
  MULTI_SOURCE_SQL,
  TYPED_TEXT_SQL,
];

async function seedArtifacts(ctx: EphemeralDbContext): Promise<void> {
  await ctx.prisma.organization.createMany({
    data: ALL_ORG_IDS.map((orgId) => ({
      id: orgId,
      clerkId: `iss7804-${orgId}`,
      name: `iss7804-${orgId}`,
      slug: `iss7804-${orgId}`,
    })),
  });

  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "artifacts"
       (id, organization_id, type, subtype, name, slug, status, created_at, updated_at)
     SELECT
       gen_random_uuid(),
       (CASE WHEN k.o < 24 THEN $1::uuid ELSE ($2::uuid[])[1 + (k.o % 11)] END),
       (CASE
          WHEN k.t < 70 THEN 'SESSION'
          WHEN k.t < 85 THEN 'BRANCH'
          WHEN k.t < 98 THEN 'DOCUMENT'
          ELSE 'DEPLOYMENT' END)::"ArtifactType",
       (CASE
          WHEN k.t < 85 OR k.t >= 98 THEN NULL
          WHEN k.s = 0 THEN 'PRD'
          WHEN k.s = 1 THEN 'IMPLEMENTATION_PLAN'
          WHEN k.s = 2 THEN 'DOC'
          WHEN k.s = 3 THEN 'FEATURE'
          ELSE 'ISSUE' END)::"ArtifactSubtype",
       'iss7804 artifact ' || g::text,
       'iss7804-' || g::text,
       'TODO',
       now() - (k.u * interval '1 minute'),
       now() - (k.u * interval '1 minute')
     FROM generate_series(1, $3::int) AS g,
          LATERAL (SELECT abs(hashtext('org' || g::text)) % 100 AS o,
                          abs(hashtext('type' || g::text)) % 100 AS t,
                          abs(hashtext('sub' || g::text)) % 5 AS s,
                          abs(hashtext('upd' || g::text)) % 900000 AS u) k`,
    ORG_ID,
    [...DECOY_ORG_IDS],
    TOTAL_ARTIFACTS
  );

  await ctx.prisma.$executeRawUnsafe(`ANALYZE ${ARTIFACTS_TABLE}`);
}

async function indexDef(
  ctx: EphemeralDbContext,
  indexName: string
): Promise<string> {
  const rows = await ctx.prisma.$queryRawUnsafe<{ indexdef: string }[]>(
    "SELECT indexdef FROM pg_indexes WHERE tablename = $1 AND indexname = $2",
    ARTIFACTS_TABLE,
    indexName
  );
  if (rows.length !== 1) {
    throw new Error(
      `Expected exactly one "${indexName}" index on "${ARTIFACTS_TABLE}", found ${rows.length}. Did its migration's CREATE INDEX statement survive, and did migrate deploy run against this database?`
    );
  }
  return rows[0].indexdef;
}

function explain(ctx: EphemeralDbContext, sql: string): Promise<string> {
  return explainWith(ctx.prisma, sql);
}

async function explainWith(
  client: RawQueryClient,
  sql: string
): Promise<string> {
  const rows = await client.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) ${sql}`,
    ORG_ID
  );
  return requireNonEmptyPlan(
    rows.map((r) => Object.values(r)[0]).join("\n"),
    `EXPLAIN of the reference-target search: ${sql}`
  );
}

const UNINDEXED_PLANNER_SETTINGS: readonly string[] = [
  "SET LOCAL enable_indexscan = off",
  "SET LOCAL enable_indexonlyscan = off",
  "SET LOCAL enable_bitmapscan = off",
];

async function compareWithAndWithout(
  ctx: EphemeralDbContext,
  statements: readonly string[]
): Promise<{ comparisons: Comparison[]; unindexedPlan: string }> {
  return await ctx.prisma.$transaction(
    async (tx) => {
      const withIndexes: TargetRow[][] = [];
      for (const sql of statements) {
        withIndexes.push(await tx.$queryRawUnsafe<TargetRow[]>(sql, ORG_ID));
      }

      for (const setting of UNINDEXED_PLANNER_SETTINGS) {
        await tx.$executeRawUnsafe(setting);
      }

      const unindexedPlan = await explainWith(tx, statements[0]);

      const comparisons: Comparison[] = [];
      for (const [index, sql] of statements.entries()) {
        comparisons.push({
          sql,
          withIndexes: withIndexes[index],
          withoutIndexes: await tx.$queryRawUnsafe<TargetRow[]>(sql, ORG_ID),
        });
      }
      return { comparisons, unindexedPlan };
    },
    { timeout: 120_000 }
  );
}

function orderEntryToSql(entry: Readonly<Record<string, string>>): string {
  const entries = Object.entries(entry);
  if (entries.length !== 1) {
    throw new Error(
      `REFERENCE_TARGET_SEARCH_ORDER_BY entry ${JSON.stringify(entry)} names ${entries.length} fields; each entry must name exactly one so the emitted ORDER BY matches the endpoint's.`
    );
  }
  const [field, direction] = entries[0];
  const column = ORDER_BY_COLUMN[field];
  if (!column) {
    throw new Error(
      `REFERENCE_TARGET_SEARCH_ORDER_BY orders by "${field}", which this suite cannot map to an "${ARTIFACTS_TABLE}" column. Add it to ORDER_BY_COLUMN and re-check that the shipped indexes still serve the new order without a sort.`
    );
  }
  return `"public"."${ARTIFACTS_TABLE}"."${column}" ${direction.toUpperCase()}`;
}
