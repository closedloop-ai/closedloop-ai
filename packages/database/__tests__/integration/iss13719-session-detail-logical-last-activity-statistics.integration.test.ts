import { randomUUID } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import {
  seedOrganization,
  seedUser,
} from "./search-document-migration-fixtures";

const DATABASE_URL = process.env.DATABASE_URL;

const STATISTICS = "session_detail_logical_last_activity_stat";
const DEFINITION = `CREATE STATISTICS public.${STATISTICS} ON COALESCE(merged_last_activity_at, last_activity_at) FROM session_detail`;
const SEEDED_DAYS = 1000;
const ANCHOR = "2001-01-01T00:00:00Z";

const planSchema = z.array(
  z.object({ Plan: z.object({ "Plan Rows": z.number() }) })
);

describe.skipIf(!DATABASE_URL)(
  "ISS-13719 session_detail logical last activity statistics",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    beforeEach(async () => {
      await client.query("BEGIN");
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("defines statistics on exactly the list's window expression", async () => {
      const { rows } = await client.query<{ definition: string }>(
        `SELECT pg_get_statisticsobjdef(oid) AS definition
           FROM pg_statistic_ext
          WHERE stxname = $1`,
        [STATISTICS]
      );

      expect(rows.map((row) => row.definition)).toEqual([DEFINITION]);
    });

    it("estimates a wide window above a narrow one, and only with the statistics", async () => {
      await seedSessionPerDay(client);
      await client.query('ANALYZE "session_detail"');
      const withStatistics = await estimateWindows(client);

      await client.query(`DROP STATISTICS ${STATISTICS}`);
      await client.query('ANALYZE "session_detail"');
      const withoutStatistics = await estimateWindows(client);

      expect(withStatistics.wide).toBeGreaterThan(withStatistics.narrow * 10);
      expect(withoutStatistics.wide).toBe(withoutStatistics.narrow);
    });
  }
);

async function seedSessionPerDay(client: Client): Promise<void> {
  const organizationId = await seedOrganization(client);
  const userId = await seedUser(client, organizationId);
  const computeTargetId = randomUUID();
  await client.query(
    `INSERT INTO compute_targets (id, organization_id, user_id, machine_name, platform, updated_at)
     VALUES ($1, $2, $3, 'iss13719-machine', 'darwin', now())`,
    [computeTargetId, organizationId, userId]
  );
  await client.query(
    `WITH seeded AS (
       INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at, created_by_id)
       SELECT gen_random_uuid(), $1, $2::"ArtifactType", 'iss13719-' || day, 'inactive', now(), now(), $3
         FROM generate_series(0, $4 - 1) AS day
       RETURNING id, name
     )
     INSERT INTO session_detail (artifact_id, compute_target_id, external_session_id,
       session_started_at, session_updated_at, updated_at, last_activity_at)
     SELECT seeded.id, $5, seeded.name, at, at, now(), at
       FROM seeded,
            LATERAL (
              SELECT $6::timestamp
                - make_interval(days => split_part(seeded.name, '-', 2)::int) AS at
            ) AS activity`,
    [
      organizationId,
      ArtifactType.Session,
      userId,
      SEEDED_DAYS,
      computeTargetId,
      ANCHOR,
    ]
  );
}

async function estimateWindows(
  client: Client
): Promise<{ narrow: number; wide: number }> {
  return {
    narrow: await estimateWindow(client, 7),
    wide: await estimateWindow(client, 365),
  };
}

async function estimateWindow(client: Client, days: number): Promise<number> {
  const { rows } = await client.query<{ "QUERY PLAN": unknown }>(
    `EXPLAIN (FORMAT JSON)
     SELECT 1 FROM session_detail
      WHERE COALESCE(merged_last_activity_at, last_activity_at)
            BETWEEN '${ANCHOR}'::timestamp - make_interval(days => ${days})
                AND '${ANCHOR}'::timestamp`
  );
  const [plan] = planSchema.parse(rows[0]?.["QUERY PLAN"]);
  if (plan === undefined) {
    throw new Error("EXPLAIN returned no plan");
  }
  return plan.Plan["Plan Rows"];
}
