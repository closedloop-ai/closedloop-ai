import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const TABLE = "agent_component_session_usage";
const INDEX_NAME = "agent_component_session_usage_kind_key_norm_idx";
const FOLD_FUNCTION = "agent_component_session_usage_normalized_key";
const TRIGGER_NAME = "agent_component_session_usage_normalized_key_sync";
const BACKFILL_MIGRATION =
  "20260820120100_iss6756_backfill_component_key_normalized";

const IDENTITY_PREFIX = "Tail";
const PROBE_KEY_RAW = `${IDENTITY_PREFIX}-7`;
const PROBE_KEY_FOLDED = PROBE_KEY_RAW.toLowerCase();
const COMPONENT_KIND = "subagent";

const WILDCARD_KEY_RAW = "Mcp__closedloop__ping";
const WILDCARD_KEY_FOLDED = WILDCARD_KEY_RAW.toLowerCase();
const WILDCARD_DECOY_KEY = "mcpXXclosedloopYYping";
const PADDED_KEY_RAW = `\r${PROBE_KEY_RAW}\t`;
const PLAIN_KEY_FOLDED = `${IDENTITY_PREFIX}-11`.toLowerCase();

let paddedRowId = "";
let wildcardRowId = "";
let wildcardDecoyRowId = "";

const TENANT_SESSIONS = 6000;
const USAGE_ROWS_PER_SESSION = 20;
const IDENTITY_TAIL_WIDTH = 400;

const DECOY_ORGS = 11;
const DECOY_SESSIONS_PER_ORG = 200;

const JS_WHITESPACE =
  "\t\n\u000B\f\r \u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF";

const TENANT_ORG_ID = randomUUID();
const DECOY_ORG_IDS: readonly string[] = Array.from(
  { length: DECOY_ORGS },
  () => randomUUID()
);
const ALL_ORG_IDS: readonly string[] = [TENANT_ORG_ID, ...DECOY_ORG_IDS];

const IDENTITY_READ_SQL = `
  SELECT "public"."${TABLE}"."id"
    FROM "public"."${TABLE}"
    LEFT JOIN "public"."session_detail" AS "orderby_1"
      ON ("orderby_1"."artifact_id") = ("public"."${TABLE}"."agent_session_id")
    LEFT JOIN "public"."session_detail" AS "j0"
      ON ("j0"."artifact_id") = ("public"."${TABLE}"."agent_session_id")
    LEFT JOIN "public"."artifacts" AS "j1" ON ("j1"."id") = ("j0"."artifact_id")
   WHERE ("public"."${TABLE}"."component_kind" = '${COMPONENT_KIND}'
     AND %%KEY_PREDICATE%%
     AND (("j1"."organization_id" = '${TENANT_ORG_ID}' AND ("j1"."id" IS NOT NULL))
      AND "j0"."session_started_at" >= '2020-01-01'
      AND ("j0"."artifact_id" IS NOT NULL)))
   ORDER BY "orderby_1"."session_started_at" DESC,
            "public"."${TABLE}"."agent_session_id" ASC,
            "public"."${TABLE}"."id" ASC
   LIMIT 20001 OFFSET 0`;

function ilikePredicate(foldedKey: string): string {
  return `"public"."${TABLE}"."component_key" ILIKE '${foldedKey}'`;
}
function foldedPredicate(foldedKey: string): string {
  return `"public"."${TABLE}"."component_key_normalized" IN ('${foldedKey}')`;
}
const ILIKE_PREDICATE = ilikePredicate(PROBE_KEY_FOLDED);
const FOLDED_PREDICATE = foldedPredicate(PROBE_KEY_FOLDED);

let ctx: EphemeralDbContext;

async function explain(keyPredicate: string): Promise<string> {
  const rows = await ctx.prisma.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (ANALYZE, COSTS OFF) ${IDENTITY_READ_SQL.replace("%%KEY_PREDICATE%%", keyPredicate)}`
  );
  return requireNonEmptyPlan(
    rows.map((row) => Object.values(row)[0]).join("\n"),
    `identity read with ${keyPredicate}`
  );
}

async function idsFor(keyPredicate: string): Promise<string[]> {
  const rows = await ctx.prisma.$queryRawUnsafe<{ id: string }[]>(
    IDENTITY_READ_SQL.replace("%%KEY_PREDICATE%%", keyPredicate)
  );
  return rows.map((row) => row.id).sort();
}

describe.skipIf(!process.env.DATABASE_URL)(
  "ISS-6756 component_key_normalized",
  () => {
    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await purgeFixtureOrganizations(
        `SELECT "id" FROM "organizations" WHERE "clerk_id" LIKE 'iss6756-%'`
      );
      await seedFixture();
    });

    afterAll(async () => {
      await settleAll(
        [
          () =>
            purgeFixtureOrganizations(
              `SELECT "id" FROM "organizations" WHERE "id" IN (${ALL_ORG_IDS.map((id) => `'${id}'::uuid`).join(",")})`
            ),
          () => analyzeFixtureTables(),
          () => teardownEphemeralDb(ctx),
        ],
        "iss6756 component_key_normalized suite teardown failed"
      );
    });

    describe("the trigger, not the application, derives the fold", () => {
      it("folds case and padding on an INSERT that omits the column", async () => {
        const id = await insertUsageRow("  ExPlOrE  ", null);

        expect(await foldOf(id)).toBe("explore");
      });

      it("strips every character JS trim() strips, not just the ASCII space", async () => {
        const padded = `${JS_WHITESPACE}Deploy${JS_WHITESPACE}`;
        const id = await insertUsageRow(padded, null);

        expect(await foldOf(id)).toBe("deploy");
        expect(await foldOf(id)).toBe(padded.toLowerCase().trim());
      });

      it("overwrites a value the writer supplied for itself", async () => {
        const id = await insertUsageRow("Reviewer", "not-the-fold");

        expect(await foldOf(id)).toBe("reviewer");
      });

      it("re-folds when an UPDATE changes component_key", async () => {
        const id = await insertUsageRow("Before", null);

        await ctx.prisma.$executeRawUnsafe(
          `UPDATE "${TABLE}" SET "component_key" = 'AfterWards' WHERE "id" = '${id}'`
        );

        expect(await foldOf(id)).toBe("afterwards");
      });

      it("leaves the fold intact on an UPDATE that does not name component_key", async () => {
        const id = await insertUsageRow("Steady", null);

        await ctx.prisma.$executeRawUnsafe(
          `UPDATE "${TABLE}" SET "invocation_count" = 7 WHERE "id" = '${id}'`
        );

        expect(await foldOf(id)).toBe("steady");
      });
    });

    it("moves a row stranded at the column default, then has nothing left to do", async () => {
      const { historical, alreadyFolded, secondRun } =
        await runShippedBackfillOverHistoricalRow();

      expect(historical.before).toBe("");
      expect(historical.after).toBe("legacy-key");
      expect(alreadyFolded.before).toBe(alreadyFolded.after);
      expect(secondRun).toBe(0);
    });

    it("leaves the trigger's own rows alone, so trigger and backfill agree", async () => {
      const rewritten = await ctx.prisma.$executeRawUnsafe(
        `UPDATE "${TABLE}"
            SET "component_key_normalized" = "${FOLD_FUNCTION}"("component_key")
          WHERE "component_key_normalized" IS DISTINCT FROM "${FOLD_FUNCTION}"("component_key")`
      );

      expect(rewritten).toBe(0);
    });

    it("draws a full collision-free identity spread for the int4 hashes that used to overflow the seed", async () => {
      for (const hash of OVERFLOWING_HASHES) {
        const [row] = await ctx.prisma.$queryRawUnsafe<
          { drawn: bigint; distinct_keys: bigint }[]
        >(
          `SELECT count(*) AS drawn, count(DISTINCT "component_key") AS distinct_keys
             FROM (${usageSeedProjection(TENANT_ORG_ID, hash)}) seeded`
        );

        expect(Number(row.drawn)).toBe(
          TENANT_SESSIONS * USAGE_ROWS_PER_SESSION
        );
        expect(Number(row.distinct_keys)).toBe(USAGE_ROWS_PER_SESSION);
      }
    });

    it("built the index on exactly (component_kind, component_key_normalized)", async () => {
      const [row] = await ctx.prisma.$queryRawUnsafe<{ indexdef: string }[]>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = '${INDEX_NAME}'`
      );

      expect(row?.indexdef).toContain(
        "btree (component_kind, component_key_normalized)"
      );
    });

    it("serves the identity read from the index instead of scanning the kind partition", async () => {
      const plan = await explain(FOLDED_PREDICATE);

      const cond = requireIndexPredicate(plan, TABLE);
      expect(cond).toContain("component_kind");
      expect(cond).toContain("component_key_normalized");
    });

    it("could never have pushed the ILIKE into an index — it is always a post-scan filter", async () => {
      const node = requireScanNode(await explain(ILIKE_PREDICATE), TABLE);

      expect(node).toContain("Filter:");
      expect(node).toContain("~~*");
      expect(node).not.toContain("component_key_normalized");
    });

    it("selects exactly the ILIKE's rows for a plain, unpadded, metacharacter-free key", async () => {
      const [folded, ilike] = await Promise.all([
        idsFor(foldedPredicate(PLAIN_KEY_FOLDED)),
        idsFor(ilikePredicate(PLAIN_KEY_FOLDED)),
      ]);

      expect(folded.length).toBeGreaterThan(0);
      expect(folded).toEqual(ilike);
    });

    it("stops matching a DIFFERENT component that ILIKE's `_` wildcard swept in", async () => {
      const [folded, ilike] = await Promise.all([
        idsFor(foldedPredicate(WILDCARD_KEY_FOLDED)),
        idsFor(ilikePredicate(WILDCARD_KEY_FOLDED)),
      ]);

      expect(folded).toEqual([wildcardRowId]);
      expect(ilike).toEqual([wildcardRowId, wildcardDecoyRowId].sort());
    });

    it("starts matching a padded stored key that ILIKE missed", async () => {
      const [folded, ilike] = await Promise.all([
        idsFor(FOLDED_PREDICATE),
        idsFor(ILIKE_PREDICATE),
      ]);

      expect(folded).toContain(paddedRowId);
      expect(ilike).not.toContain(paddedRowId);
    });
  }
);

async function purgeFixtureOrganizations(selector: string): Promise<void> {
  await settleAll(
    [
      `DELETE FROM "artifacts" WHERE "organization_id" IN (${selector})`,
      `DELETE FROM "compute_targets" WHERE "organization_id" IN (${selector})`,
      `DELETE FROM "users" WHERE "organization_id" IN (${selector})`,
      `DELETE FROM "organizations" WHERE "id" IN (${selector})`,
    ].map((statement) => () => ctx.prisma.$executeRawUnsafe(statement)),
    `iss6756 fixture purge failed for ${selector}`
  );
}

async function analyzeFixtureTables(): Promise<void> {
  await settleAll(
    [TABLE, "session_detail", "artifacts"].map(
      (table) => () => ctx.prisma.$executeRawUnsafe(`ANALYZE "${table}"`)
    ),
    "iss6756 post-teardown ANALYZE failed"
  );
}

async function runShippedBackfillOverHistoricalRow(): Promise<{
  historical: { before: string; after: string };
  alreadyFolded: { before: string; after: string };
  secondRun: number;
}> {
  const backfillSql = readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "prisma",
      "migrations",
      BACKFILL_MIGRATION,
      "migration.sql"
    ),
    "utf8"
  );

  let captured: {
    historical: { before: string; after: string };
    alreadyFolded: { before: string; after: string };
    secondRun: number;
  } | null = null;
  try {
    await ctx.prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          `ALTER TABLE "${TABLE}" DISABLE TRIGGER "${TRIGGER_NAME}"`
        );
        const historicalId = await insertProbeRow(tx, "Legacy-Key", "");
        await tx.$executeRawUnsafe(
          `ALTER TABLE "${TABLE}" ENABLE TRIGGER "${TRIGGER_NAME}"`
        );
        const foldedId = await insertProbeRow(tx, "Already-Folded", null);

        const before = {
          historical: await foldOfIn(tx, historicalId),
          alreadyFolded: await foldOfIn(tx, foldedId),
        };
        await tx.$executeRawUnsafe(backfillSql);
        const after = {
          historical: await foldOfIn(tx, historicalId),
          alreadyFolded: await foldOfIn(tx, foldedId),
        };
        const secondRun = await tx.$executeRawUnsafe(
          `UPDATE "${TABLE}"
              SET "component_key_normalized" = "${FOLD_FUNCTION}"("component_key")
            WHERE "component_key_normalized" IS DISTINCT FROM "${FOLD_FUNCTION}"("component_key")`
        );

        captured = {
          historical: {
            before: before.historical,
            after: after.historical,
          },
          alreadyFolded: {
            before: before.alreadyFolded,
            after: after.alreadyFolded,
          },
          secondRun,
        };
        throw new BackfillRollbackSignal();
      },
      { timeout: 120_000 }
    );
  } catch (error) {
    if (!(error instanceof BackfillRollbackSignal)) {
      throw error;
    }
  }
  if (captured === null) {
    throw new Error(
      "iss6756: the rollback transaction captured no result, so the case cannot be evaluated"
    );
  }
  return captured;
}

class BackfillRollbackSignal extends Error {
  constructor() {
    super("iss6756: intentional rollback");
  }
}

async function foldOfIn(
  client: { $queryRawUnsafe: typeof ctx.prisma.$queryRawUnsafe },
  id: string
): Promise<string> {
  const [row] = await client.$queryRawUnsafe<
    { component_key_normalized: string }[]
  >(
    `SELECT "component_key_normalized" FROM "${TABLE}" WHERE "id" = $1::uuid`,
    id
  );
  return row.component_key_normalized;
}

async function insertProbeRow(
  client: { $executeRawUnsafe: typeof ctx.prisma.$executeRawUnsafe },
  componentKey: string,
  suppliedFold: string | null
): Promise<string> {
  const id = randomUUID();
  const columns = suppliedFold === null ? "" : `, "component_key_normalized"`;
  const values = suppliedFold === null ? "" : ", $3";
  await client.$executeRawUnsafe(
    `INSERT INTO "${TABLE}" ("id", "agent_session_id", "component_kind", "component_key", "git_branch", "created_at", "updated_at"${columns})
     SELECT $1::uuid, sd."artifact_id", 'backfill-probe', $2, '', NOW(), NOW()${values}
       FROM "session_detail" sd
       JOIN "artifacts" a ON a."id" = sd."artifact_id"
      WHERE a."organization_id" = '${TENANT_ORG_ID}'
      LIMIT 1`,
    ...(suppliedFold === null
      ? [id, componentKey]
      : [id, componentKey, suppliedFold])
  );
  return id;
}

async function foldOf(id: string): Promise<string> {
  const [row] = await ctx.prisma.$queryRawUnsafe<
    { component_key_normalized: string }[]
  >(
    `SELECT "component_key_normalized" FROM "${TABLE}" WHERE "id" = $1::uuid`,
    id
  );
  return row.component_key_normalized;
}

async function insertUsageRow(
  componentKey: string,
  suppliedFold: string | null
): Promise<string> {
  const id = randomUUID();
  const columns = suppliedFold === null ? "" : `, "component_key_normalized"`;
  const values = suppliedFold === null ? "" : ", $3";
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "${TABLE}" ("id", "agent_session_id", "component_kind", "component_key", "git_branch", "created_at", "updated_at"${columns})
     SELECT $1::uuid, sd."artifact_id", 'trigger-probe', $2, '', NOW(), NOW()${values}
       FROM "session_detail" sd
       JOIN "artifacts" a ON a."id" = sd."artifact_id"
      WHERE a."organization_id" = '${TENANT_ORG_ID}'
      LIMIT 1`,
    ...(suppliedFold === null
      ? [id, componentKey]
      : [id, componentKey, suppliedFold])
  );
  return id;
}

async function seedDeltaRows(): Promise<void> {
  const sessions = await ctx.prisma.$queryRawUnsafe<{ artifact_id: string }[]>(
    `SELECT sd."artifact_id"
       FROM "session_detail" sd
       JOIN "artifacts" a ON a."id" = sd."artifact_id"
      WHERE a."organization_id" = $1::uuid
      ORDER BY sd."artifact_id"
      LIMIT 3`,
    TENANT_ORG_ID
  );
  const rows: [string, string][] = [
    [PADDED_KEY_RAW, sessions[0].artifact_id],
    [WILDCARD_KEY_RAW, sessions[1].artifact_id],
    [WILDCARD_DECOY_KEY, sessions[2].artifact_id],
  ];
  const ids: string[] = [];
  for (const [componentKey, sessionId] of rows) {
    const id = randomUUID();
    ids.push(id);
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "${TABLE}" ("id", "agent_session_id", "component_kind", "component_key", "git_branch", "invocation_count", "last_invoked_at", "created_at", "updated_at")
       VALUES ($1::uuid, $2::uuid, '${COMPONENT_KIND}', $3, 'iss6756-delta', 1, NOW(), NOW(), NOW())`,
      id,
      sessionId,
      componentKey
    );
  }
  [paddedRowId, wildcardRowId, wildcardDecoyRowId] = ids;
}

async function seedFixture(): Promise<void> {
  for (const [index, orgId] of ALL_ORG_IDS.entries()) {
    const userId = randomUUID();
    const computeTargetId = randomUUID();
    const sessions = index === 0 ? TENANT_SESSIONS : DECOY_SESSIONS_PER_ORG;
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "created_at", "updated_at")
       VALUES ('${orgId}'::uuid, 'iss6756-${orgId}', 'ISS-6756 ${index}', 'iss6756-${orgId}', NOW(), NOW())`
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "created_at", "updated_at")
       VALUES ('${userId}'::uuid, 'iss6756-u-${userId}', '${orgId}'::uuid, '${userId}@iss6756.test', NOW(), NOW())`
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "compute_targets" ("id", "organization_id", "user_id", "machine_name", "platform", "updated_at")
       VALUES ('${computeTargetId}'::uuid, '${orgId}'::uuid, '${userId}'::uuid, 'iss6756', 'darwin', NOW())`
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "artifacts" ("id", "organization_id", "type", "name", "status", "created_at", "updated_at")
       SELECT gen_random_uuid(), '${orgId}'::uuid, 'SESSION', 'iss6756-'||g, 'active', NOW(), NOW()
         FROM generate_series(1, ${sessions}) g`
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "session_detail" ("artifact_id", "compute_target_id", "external_session_id", "session_started_at", "session_updated_at", "last_activity_at", "updated_at")
       SELECT a."id", '${computeTargetId}'::uuid, 'iss6756-'||a."id", NOW() - (random() * interval '60 days'), NOW(), NOW(), NOW()
         FROM "artifacts" a
        WHERE a."organization_id" = '${orgId}'::uuid`
    );
    await ctx.prisma.$executeRawUnsafe(
      `INSERT INTO "${TABLE}" ("id", "agent_session_id", "component_kind", "component_key", "git_branch", "invocation_count", "last_invoked_at", "created_at", "updated_at")
       ${usageSeedProjection(orgId, `hashtext(sd."artifact_id"::text)`)}`
    );
  }
  await seedDeltaRows();
  await ctx.prisma.$executeRawUnsafe(`ANALYZE "${TABLE}"`);
  await ctx.prisma.$executeRawUnsafe(`ANALYZE "session_detail"`);
  await ctx.prisma.$executeRawUnsafe(`ANALYZE "artifacts"`);
}

function identityTailExpression(hashExpression: string): string {
  return `(((abs((${hashExpression})::bigint) + g * 977) % ${IDENTITY_TAIL_WIDTH}) + 1)`;
}

function usageSeedProjection(orgId: string, hashExpression: string): string {
  return `SELECT gen_random_uuid(), sd."artifact_id", '${COMPONENT_KIND}',
              '${IDENTITY_PREFIX}-'||${identityTailExpression(hashExpression)} AS "component_key",
              '', 1, NOW(), NOW(), NOW()
         FROM "session_detail" sd
         JOIN "artifacts" a ON a."id" = sd."artifact_id"
             AND a."organization_id" = '${orgId}'::uuid,
              generate_series(1, ${USAGE_ROWS_PER_SESSION}) g`;
}

const OVERFLOWING_HASHES: readonly string[] = [
  "2147483647::int4",
  "(-2147483648)::int4",
  "2147466703::int4",
];
