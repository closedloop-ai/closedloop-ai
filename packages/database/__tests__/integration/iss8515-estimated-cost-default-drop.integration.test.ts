import { randomUUID } from "node:crypto";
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
import {
  type SessionDetailSeed,
  seedSessionDetailParents,
} from "../test-helpers/session-detail-seed";

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)(
  "ISS-8515 session_detail.estimated_cost after DROP DEFAULT",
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

    it("no longer declares a default for the column", async () => {
      const { rows } = await client.query<{
        column_default: string | null;
        is_nullable: string;
      }>(
        `SELECT column_default, is_nullable
         FROM information_schema.columns
         WHERE table_name = 'session_detail' AND column_name = 'estimated_cost'`
      );

      expect(rows).toHaveLength(1);
      expect(rows[0].column_default).toBeNull();
      expect(rows[0].is_nullable).toBe("YES");
    });

    it("stores NULL for an insert that omits the column, and 0 when one is named", async () => {
      const seed = await seedSessionDetailParents(client, "iss8515");

      const omitted = await insertSessionDetail(client, seed, {
        namedCost: null,
      });
      const explicitZero = await insertSessionDetail(client, seed, {
        namedCost: 0,
      });

      expect(omitted).toBeNull();
      expect(explicitZero).toBe("0.000000");
    });
  }
);

async function insertSessionDetail(
  client: Client,
  seed: SessionDetailSeed,
  options: { namedCost: number | null }
): Promise<string | null> {
  const artifactId = randomUUID();
  await client.query(
    `INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at)
     VALUES ($1, $2, 'SESSION', 'iss8515', 'active', now(), now())`,
    [artifactId, seed.organizationId]
  );

  const columns = [
    "artifact_id",
    "compute_target_id",
    "external_session_id",
    "session_started_at",
    "session_updated_at",
    "last_activity_at",
    "updated_at",
  ];
  const values: unknown[] = [
    artifactId,
    seed.computeTargetId,
    `ext-${artifactId}`,
  ];
  let sql = `INSERT INTO session_detail (${columns.join(", ")}${
    options.namedCost === null ? "" : ", estimated_cost"
  }) VALUES ($1, $2, $3, now(), now(), now(), now()${
    options.namedCost === null ? "" : ", $4"
  })`;
  if (options.namedCost !== null) {
    values.push(options.namedCost);
    sql = sql.replace("$4", `$${values.length}`);
  }
  await client.query(sql, values);

  const { rows } = await client.query<{ estimated_cost: string | null }>(
    "SELECT estimated_cost FROM session_detail WHERE artifact_id = $1",
    [artifactId]
  );
  return rows[0].estimated_cost;
}
