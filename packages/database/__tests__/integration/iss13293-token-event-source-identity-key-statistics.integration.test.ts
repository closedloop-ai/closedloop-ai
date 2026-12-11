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

const STATISTICS = "agent_session_token_events_identity_keys_stat";
const DEFINITION = `CREATE STATISTICS public.${STATISTICS} ON (source_identity ->> 'availability'::text), (source_identity ->> 'scheme'::text) FROM agent_session_token_events`;

const AVAILABLE = "iss13293-available";
const HOT_SCHEME = "iss13293-scheme-hot";
const OTHER_SCHEME = "iss13293-scheme-other";
const UNAVAILABLE = "iss13293-unavailable";

const HOT_ROWS = 20_000;
const AVAILABLE_OTHER_SCHEME_ROWS = 3750;
const UNAVAILABLE_ROWS = 8850;
const NULL_IDENTITY_ROWS = 2600;
const AVAILABLE_ROWS = HOT_ROWS + AVAILABLE_OTHER_SCHEME_ROWS;
const TOTAL_ROWS = AVAILABLE_ROWS + UNAVAILABLE_ROWS + NULL_IDENTITY_ROWS;
const INDEPENDENT_PRODUCT = Math.round(
  (AVAILABLE_ROWS * HOT_ROWS) / TOTAL_ROWS
);
const DISCRIMINATING_FLOOR = Math.round((INDEPENDENT_PRODUCT + HOT_ROWS) / 2);

const planSchema = z.array(
  z.object({ Plan: z.object({ "Plan Rows": z.number() }) })
);

describe.skipIf(!DATABASE_URL)(
  "ISS-13293 token event source_identity key statistics",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.query('ANALYZE "agent_session_token_events"');
      await client.end();
    });

    beforeEach(async () => {
      await client.query("BEGIN");
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("defines statistics on exactly the two keys the filter extracts", async () => {
      const { rows } = await client.query<{ definition: string }>(
        `SELECT pg_get_statisticsobjdef(oid) AS definition
           FROM pg_statistic_ext
          WHERE stxname = $1`,
        [STATISTICS]
      );

      expect(rows.map((row) => row.definition)).toEqual([DEFINITION]);
    });

    it("builds the multivariate kinds, not per-key statistics alone", async () => {
      await seedTokenEvents(client);
      await client.query('ANALYZE "agent_session_token_events"');

      const { rows } = await client.query<{
        ndistinct: boolean;
        dependencies: boolean;
        mcv: boolean;
      }>(
        `SELECT data.stxdndistinct IS NOT NULL AS ndistinct,
                data.stxddependencies IS NOT NULL AS dependencies,
                data.stxdmcv IS NOT NULL AS mcv
           FROM pg_statistic_ext AS object
           JOIN pg_statistic_ext_data AS data ON data.stxoid = object.oid
          WHERE object.stxname = $1`,
        [STATISTICS]
      );

      expect(rows).toEqual([
        { ndistinct: true, dependencies: true, mcv: true },
      ]);
    });

    it("sizes the two keys ANDed from the population, and only with the statistics", async () => {
      await seedTokenEvents(client);
      await client.query('ANALYZE "agent_session_token_events"');
      const withStatistics = await estimates(client);

      await client.query(`DROP STATISTICS ${STATISTICS}`);
      await client.query('ANALYZE "agent_session_token_events"');
      const withoutStatistics = await estimates(client);

      expect(withStatistics.bothKeys).toBeGreaterThan(DISCRIMINATING_FLOOR);
      expect(withoutStatistics.bothKeys * 100).toBeLessThan(
        withoutStatistics.availability
      );
    });
  }
);

async function seedTokenEvents(client: Client): Promise<void> {
  const organizationId = await seedOrganization(client);
  const userId = await seedUser(client, organizationId);
  const computeTargetId = randomUUID();
  await client.query(
    `INSERT INTO compute_targets (id, organization_id, user_id, machine_name, platform, updated_at)
     VALUES ($1, $2, $3, 'iss13293-machine', 'darwin', now())`,
    [computeTargetId, organizationId, userId]
  );
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at, created_by_id)
     VALUES (gen_random_uuid(), $1, $2::"ArtifactType", 'iss13293-session', 'inactive', now(), now(), $3)
     RETURNING id`,
    [organizationId, ArtifactType.Session, userId]
  );
  const sessionArtifactId = rows[0]?.id;
  if (sessionArtifactId === undefined) {
    throw new Error("seeding the session artifact returned no row");
  }
  await client.query(
    `INSERT INTO session_detail (artifact_id, compute_target_id, external_session_id,
       session_started_at, session_updated_at, updated_at, last_activity_at)
     VALUES ($1, $2, 'iss13293-external', now(), now(), now(), now())`,
    [sessionArtifactId, computeTargetId]
  );
  await client.query(
    `INSERT INTO agent_session_token_events
       (id, agent_session_id, external_event_id, model, event_created_at, source_identity)
     SELECT gen_random_uuid(),
            $1,
            'iss13293-' || event,
            'iss13293-model',
            now(),
            CASE
              WHEN event < $2::int
                THEN jsonb_build_object('availability', $6::text, 'scheme', $7::text)
              WHEN event < $2::int + $3::int
                THEN jsonb_build_object('availability', $6::text, 'scheme', $8::text)
              WHEN event < $2::int + $3::int + $4::int
                THEN jsonb_build_object('availability', $9::text)
              ELSE NULL
            END
       FROM generate_series(0, $2::int + $3::int + $4::int + $5::int - 1) AS event`,
    [
      sessionArtifactId,
      HOT_ROWS,
      AVAILABLE_OTHER_SCHEME_ROWS,
      UNAVAILABLE_ROWS,
      NULL_IDENTITY_ROWS,
      AVAILABLE,
      HOT_SCHEME,
      OTHER_SCHEME,
      UNAVAILABLE,
    ]
  );
}

async function estimates(
  client: Client
): Promise<{ availability: number; bothKeys: number }> {
  return {
    availability: await estimate(
      client,
      `source_identity ->> 'availability' = '${AVAILABLE}'`
    ),
    bothKeys: await estimate(
      client,
      `source_identity ->> 'availability' = '${AVAILABLE}'
         AND source_identity ->> 'scheme' = '${HOT_SCHEME}'`
    ),
  };
}

async function estimate(client: Client, predicate: string): Promise<number> {
  const { rows } = await client.query<{ "QUERY PLAN": unknown }>(
    `EXPLAIN (FORMAT JSON)
     SELECT 1 FROM agent_session_token_events WHERE ${predicate}`
  );
  const [plan] = planSchema.parse(rows[0]?.["QUERY PLAN"]);
  if (plan === undefined) {
    throw new Error("EXPLAIN returned no plan");
  }
  return plan.Plan["Plan Rows"];
}
