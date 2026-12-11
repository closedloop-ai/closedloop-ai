import { randomUUID } from "node:crypto";
import { BranchStatus } from "@repo/api/src/types/branch";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ArtifactSubtype,
  ArtifactType,
  DocumentStatus,
  FeatureStatus,
} from "../../generated/enums";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";
import {
  requireIndexPredicate,
  requireNonEmptyPlan,
  requireRowsRemovedByFilter,
  requireScanNode,
} from "../test-helpers/explain-plan";
import {
  analyzeTables,
  makePlannerDecoyOrgIds,
  purgeFixtureOrganizations,
} from "../test-helpers/planner-fixture";
import { settleAll } from "../test-helpers/settle-all";

const ARTIFACTS_TABLE = "artifacts";
const ORG_ID = randomUUID();

const FIXTURE_PREFIX = "iss9760-";

const DECOY_ORG_IDS = makePlannerDecoyOrgIds();
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...DECOY_ORG_IDS];

const TOTAL_ARTIFACTS = 60_000;

const PARENTED_DOCUMENT_SHARE = 65;

const SEARCH_TERM = "Runbook";

type DocumentRow = { id: string };

describe.skipIf(!process.env.DATABASE_URL)(
  "Documents server-side search access path (ISS-9760)",
  () => {
    let ctx: EphemeralDbContext;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await purgeFixtureOrgs(
        ctx,
        `SELECT "id" FROM "organizations" WHERE "clerk_id" LIKE '${FIXTURE_PREFIX}%'`
      );
      await seedArtifacts(ctx);
    }, 300_000);

    afterAll(async () => {
      if (!ctx) {
        return;
      }
      await settleAll(
        [
          () =>
            purgeFixtureOrgs(
              ctx,
              `SELECT "id" FROM "organizations" WHERE "id" = ANY('{${ALL_ORG_IDS.join(",")}}'::uuid[])`
            ),
          () => teardownEphemeralDb(ctx),
        ],
        "documents search access-path suite teardown failed"
      );
    }, 300_000);

    it("seeds a tenant that actually holds the Documents population", async () => {
      const [row] = await ctx.prisma.$queryRawUnsafe<
        { documents: bigint; matching: bigint; parented: bigint }[]
      >(
        `SELECT count(*) FILTER (WHERE type = $2::"ArtifactType" AND subtype = $3::"ArtifactSubtype" AND project_id IS NULL) AS documents,
                count(*) FILTER (WHERE type = $2::"ArtifactType" AND subtype = $3::"ArtifactSubtype" AND project_id IS NULL AND (name ILIKE $4 OR slug ILIKE $4)) AS matching,
                count(*) FILTER (WHERE project_id IS NOT NULL) AS parented
           FROM "artifacts" WHERE organization_id = $1::uuid`,
        ORG_ID,
        ArtifactType.DOCUMENT,
        ArtifactSubtype.DOC,
        `%${SEARCH_TERM}%`
      );

      expect(Number(row.documents)).toBeGreaterThan(100);
      expect(Number(row.matching)).toBeGreaterThan(0);
      expect(Number(row.matching)).toBeLessThan(Number(row.documents));
      expect(Number(row.parented)).toBeGreaterThan(0);
    });

    it("reaches the table through the same index with and without a term", async () => {
      const unsearched = await explain(ctx, unsearchedPageSql());
      const searched = await explain(ctx, searchedPageSql());

      const unsearchedCond = requireIndexPredicate(unsearched, ARTIFACTS_TABLE);
      const searchedCond = requireIndexPredicate(searched, ARTIFACTS_TABLE);
      expect(searchedCond).toBe(unsearchedCond);

      expect(searchedCond).not.toContain("name");
      expect(searchedCond).not.toContain("slug");
    });

    it("evaluates the term as a filter on rows the unsearched read already draws", async () => {
      const unsearched = requireScanNode(
        await explain(ctx, unsearchedPageSql()),
        ARTIFACTS_TABLE
      );
      const searched = requireScanNode(
        await explain(ctx, searchedPageSql()),
        ARTIFACTS_TABLE
      );

      expect(heapBlocksOf(searched)).toBe(heapBlocksOf(unsearched));

      requireNoFilterLine(unsearched);

      expect(requireRowsRemovedByFilter(searched)).toBeGreaterThan(0);
      expect(filterOf(searched)).toContain(CASE_INSENSITIVE_LIKE_OPERATOR);
    });

    it("narrows the unsearched population rather than drawing a different one", async () => {
      const unsearched = await rows(ctx, unsearchedPageSql());
      const searched = await rows(ctx, searchedPageSql());

      expect(searched.length).toBeGreaterThan(0);
      expect(searched.length).toBeLessThan(unsearched.length);

      const population = new Set(unsearched.map((row) => row.id));
      expect(searched.filter((row) => !population.has(row.id))).toEqual([]);
    });
  }
);

const SELECT_PREFIX = `SELECT "public"."artifacts"."id", "public"."artifacts"."organization_id", "public"."artifacts"."project_id", "public"."artifacts"."type"::text, "public"."artifacts"."subtype"::text, "public"."artifacts"."template_for_type"::text, "public"."artifacts"."name", "public"."artifacts"."slug", "public"."artifacts"."assignee_id", "public"."artifacts"."status", "public"."artifacts"."priority"::text, "public"."artifacts"."due_date", "public"."artifacts"."external_url", "public"."artifacts"."sort_order", "public"."artifacts"."created_at", "public"."artifacts"."created_by_id", "public"."artifacts"."updated_at" FROM "public"."artifacts" WHERE `;

const ORDER_SUFFIX = ` ORDER BY "public"."artifacts"."created_at" DESC, "public"."artifacts"."id" DESC OFFSET 0`;

function basePredicate(): string {
  return `"public"."artifacts"."organization_id" = $1::uuid AND "public"."artifacts"."project_id" IS NULL AND "public"."artifacts"."subtype" = CAST('${ArtifactSubtype.DOC}'::text AS "public"."ArtifactSubtype") AND "public"."artifacts"."type" = CAST('${ArtifactType.DOCUMENT}'::text AS "public"."ArtifactType")`;
}

function searchPredicate(): string {
  return `("public"."artifacts"."name" ILIKE ('%' || '${SEARCH_TERM}' || '%') OR "public"."artifacts"."slug" ILIKE ('%' || '${SEARCH_TERM}' || '%'))`;
}

function unsearchedPageSql(): string {
  return `${SELECT_PREFIX}(${basePredicate()})${ORDER_SUFFIX}`;
}

function searchedPageSql(): string {
  return `${SELECT_PREFIX}(${basePredicate()} AND ${searchPredicate()})${ORDER_SUFFIX}`;
}

async function purgeFixtureOrgs(
  ctx: EphemeralDbContext,
  selector: string
): Promise<void> {
  await purgeFixtureOrganizations(ctx.prisma, {
    selector,
    leafDeletes: [
      `DELETE FROM "artifacts" WHERE "organization_id" IN (${selector})`,
      `DELETE FROM "projects" WHERE "organization_id" IN (${selector})`,
      `DELETE FROM "users" WHERE "organization_id" IN (${selector})`,
    ],
    label: `iss9760 fixture purge failed for ${selector}`,
  });
}

async function seedArtifacts(ctx: EphemeralDbContext): Promise<void> {
  for (const orgId of ALL_ORG_IDS) {
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "created_at", "updated_at")
       VALUES ($1::uuid, '${FIXTURE_PREFIX}' || $1::text, '${FIXTURE_PREFIX}' || $1::text, '${FIXTURE_PREFIX}' || $1::text, NOW(), NOW())`,
      orgId
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "created_at", "updated_at")
       VALUES ($1::uuid, '${FIXTURE_PREFIX}u-' || $1::text, $1::uuid, $1::text || '@iss9760.test', NOW(), NOW())`,
      orgId
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "projects" ("id", "organization_id", "name", "slug", "created_by_id", "settings", "created_at", "updated_at")
       VALUES ($1::uuid, $1::uuid, '${FIXTURE_PREFIX}' || $1::text, '${FIXTURE_PREFIX}' || $1::text, $1::uuid, '{}'::jsonb, NOW(), NOW())`,
      orgId
    );
  }

  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "artifacts"
       (id, organization_id, project_id, type, subtype, name, slug, status, created_at, updated_at)
     SELECT
       gen_random_uuid(),
       o.org,
       (CASE WHEN k.t >= 85 AND k.t < 98 AND k.p < ${PARENTED_DOCUMENT_SHARE} THEN o.org ELSE NULL END),
       (CASE
          WHEN k.t < 70 THEN '${ArtifactType.SESSION}'
          WHEN k.t < 85 THEN '${ArtifactType.BRANCH}'
          WHEN k.t < 98 THEN '${ArtifactType.DOCUMENT}'
          ELSE '${ArtifactType.DEPLOYMENT}' END)::"ArtifactType",
       (CASE
          WHEN k.t < 85 OR k.t >= 98 THEN NULL
          WHEN k.s < 40 THEN '${ArtifactSubtype.DOC}'
          WHEN k.s < 55 THEN '${ArtifactSubtype.PRD}'
          WHEN k.s < 70 THEN '${ArtifactSubtype.IMPLEMENTATION_PLAN}'
          WHEN k.s < 85 THEN '${ArtifactSubtype.FEATURE}'
          ELSE '${ArtifactSubtype.ISSUE}' END)::"ArtifactSubtype",
       (ARRAY['${SEARCH_TERM}','Postmortem','Design','Migration','Rollout','Onboarding',
              'Security','Telemetry','Billing','Ingest','Gateway','Scheduler'])[1 + k.w]
         || ' ' ||
       (ARRAY['notes','plan','review','spec','checklist','summary'])[1 + k.v]
         || ' ' || g::text,
       '${FIXTURE_PREFIX}' || g::text,
       (CASE
          WHEN k.t < 70 THEN '${SESSION_STATUS.ACTIVE}'
          WHEN k.t < 85 THEN '${BranchStatus.Open}'
          WHEN k.t >= 98 THEN '${DEPLOYMENT_SEED_STATE}'
          WHEN k.s < 70 THEN '${DocumentStatus.DRAFT}'
          ELSE '${FeatureStatus.TODO}' END),
       now() - (k.c * interval '1 minute'),
       now() - (k.c * interval '1 minute')
     FROM generate_series(1, $3::int) AS g,
          LATERAL (SELECT abs(hashtext('org' || g::text)) % 100 AS o,
                          abs(hashtext('type' || g::text)) % 100 AS t,
                          abs(hashtext('sub' || g::text)) % 100 AS s,
                          abs(hashtext('proj' || g::text)) % 100 AS p,
                          abs(hashtext('word' || g::text)) % 12 AS w,
                          abs(hashtext('verb' || g::text)) % 6 AS v,
                          abs(hashtext('made' || g::text)) % 900000 AS c) k,
          LATERAL (SELECT CASE WHEN k.o < 24 THEN $1::uuid
                               ELSE ($2::uuid[])[1 + (k.o % 11)] END AS org) o`,
    ORG_ID,
    [...DECOY_ORG_IDS],
    TOTAL_ARTIFACTS
  );

  await analyzeTables(ctx.prisma, [ARTIFACTS_TABLE]);
}

const DEPLOYMENT_SEED_STATE = "success";

const CASE_INSENSITIVE_LIKE_OPERATOR = "~~*";

function filterOf(scanNode: string): string {
  const line = scanNode
    .split("\n")
    .find((candidate) => candidate.includes(FILTER_LABEL));
  if (!line) {
    throw new Error(
      `The scan node exposes no "${FILTER_LABEL}" line, so the claim that the term is applied as a post-scan filter cannot be evaluated and fails closed. A plan that pushed the term into an index would land here.\nScan node:\n${scanNode}`
    );
  }
  return line;
}

const FILTER_LABEL = "Filter:";

function heapBlocksOf(scanNode: string): number {
  const match = scanNode.match(HEAP_BLOCKS_RE);
  if (!match) {
    throw new Error(
      `The scan node exposes no "Heap Blocks: exact=" line, so the heap-identity comparison cannot be evaluated and fails closed rather than defaulting to zero — two zeroes would compare equal and report the sameness this suite exists to prove.\nScan node:\n${scanNode}`
    );
  }
  return Number.parseInt(match[1], 10);
}

const HEAP_BLOCKS_RE = /Heap Blocks: exact=(\d+)/;

async function explain(ctx: EphemeralDbContext, sql: string): Promise<string> {
  const planRows = await ctx.prisma.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF) ${sql}`,
    ORG_ID
  );
  return requireNonEmptyPlan(
    planRows.map((row) => Object.values(row)[0]).join("\n"),
    `EXPLAIN of the Documents list read: ${sql}`
  );
}

async function rows(
  ctx: EphemeralDbContext,
  sql: string
): Promise<DocumentRow[]> {
  return await ctx.prisma.$queryRawUnsafe<DocumentRow[]>(sql, ORG_ID);
}

function requireNoFilterLine(scanNode: string): void {
  const line = scanNode
    .split("\n")
    .find((candidate) => candidate.includes(FILTER_LABEL));
  if (line) {
    throw new Error(
      `The unsearched control exposes a "${FILTER_LABEL}" line, so it is no longer the filterless population the searched arm is compared against and the term's own contribution can no longer be read off its \`Rows Removed by Filter\`. Re-read the base predicate's access path before adjusting this.\nScan node:\n${scanNode}`
    );
  }
}
