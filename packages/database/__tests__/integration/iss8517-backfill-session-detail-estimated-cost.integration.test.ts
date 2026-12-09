import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const MIGRATION =
  "20260903140000_iss8517_backfill_session_detail_estimated_cost";

const CEILING_DECLARATION = "max_inline_rows CONSTANT bigint";
const SHIPPED_CEILING = "250000";
const TEST_CEILING = 2;

const ARM_1_RAISE_RE = /ISS-8517 arm 1/;
const ARM_2_RAISE_RE = /ISS-8517 arm 2/;

function shippedMigrationSql(): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "prisma",
      "migrations",
      MIGRATION,
      "migration.sql"
    ),
    "utf8"
  );
}

function migrationWithCeiling(ceiling: number): string {
  const shipped = shippedMigrationSql();
  const lowered = shipped.replace(
    `${CEILING_DECLARATION} := ${SHIPPED_CEILING}`,
    `${CEILING_DECLARATION} := ${ceiling}`
  );
  if (lowered === shipped) {
    throw new Error(`${MIGRATION}: ceiling declaration not found to lower`);
  }
  return lowered;
}

describe.skipIf(!DATABASE_URL)(
  "ISS-8517 session_detail.estimated_cost backfill",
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

    it("arm 1 repairs only the unknowns that a positive rollup can vouch for", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");

      const repairableFromNull = await seedSession(client, seed, {
        storedCost: null,
        rollupCost: 0.5,
      });
      const repairableFromZero = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0.5,
      });
      const alreadyPriced = await seedSession(client, seed, {
        storedCost: 9.99,
        rollupCost: 0.5,
      });
      const negativeRollup = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: -0.5,
      });

      await client.query(shippedMigrationSql());

      expect(await readCost(client, repairableFromNull)).toBe("0.500000");
      expect(await readCost(client, repairableFromZero)).toBe("0.500000");
      expect(await readCost(client, alreadyPriced)).toBe("9.990000");
      expect(await readCost(client, negativeRollup)).toBeNull();
    });

    it("arm 2 clears the fabricated zeros and nothing else", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");

      const unmeasuredZero = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0,
      });
      const unmeasuredZeroNoRollup = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: null,
      });
      const hasTokenUsageRows = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0,
        tokenUsageRows: 1,
      });
      const rollupHasTokens = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0,
        rollupCacheReadTokens: 12,
      });
      const repairedByArmOne = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0.5,
      });
      const alreadyNull = await seedSession(client, seed, {
        storedCost: null,
        rollupCost: 0,
      });
      const alreadyNullNoRollup = await seedSession(client, seed, {
        storedCost: null,
        rollupCost: null,
      });
      const positive = await seedSession(client, seed, {
        storedCost: 9.99,
        rollupCost: 0,
      });

      await client.query(shippedMigrationSql());

      expect(await readCost(client, unmeasuredZero)).toBeNull();
      expect(await readCost(client, unmeasuredZeroNoRollup)).toBeNull();
      expect(await readCost(client, hasTokenUsageRows)).toBe("0.000000");
      expect(await readCost(client, rollupHasTokens)).toBe("0.000000");
      expect(await readCost(client, repairedByArmOne)).toBe("0.500000");
      expect(await readCost(client, alreadyNull)).toBeNull();
      expect(await readCost(client, alreadyNullNoRollup)).toBeNull();
      expect(await readCost(client, positive)).toBe("9.990000");
    });

    it("moves the cost without touching either row's updated_at", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");
      const repaired = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0.5,
      });
      const cleared = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0,
      });

      await client.query(
        "UPDATE session_detail SET updated_at = TIMESTAMP '2020-01-01 00:00:00' WHERE artifact_id = ANY($1)",
        [[repaired, cleared]]
      );
      const beforeRepaired = await readUpdatedAt(client, repaired);
      const beforeCleared = await readUpdatedAt(client, cleared);

      await client.query(shippedMigrationSql());

      expect(await readCost(client, repaired)).toBe("0.500000");
      expect(await readCost(client, cleared)).toBeNull();
      expect(await readUpdatedAt(client, repaired)).toEqual(beforeRepaired);
      expect(await readUpdatedAt(client, cleared)).toEqual(beforeCleared);
    });

    it("is idempotent: a second application moves nothing, in either arm", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");
      const repaired = await seedSession(client, seed, {
        storedCost: null,
        rollupCost: 0.5,
      });
      const cleared = await seedSession(client, seed, {
        storedCost: 0,
        rollupCost: 0,
      });

      await client.query(shippedMigrationSql());
      const repairedAfterFirst = await readCost(client, repaired);
      const clearedAfterFirst = await readCost(client, cleared);

      await client.query(shippedMigrationSql());

      expect(repairedAfterFirst).toBe("0.500000");
      expect(clearedAfterFirst).toBeNull();
      expect(await readCost(client, repaired)).toBe(repairedAfterFirst);
      expect(await readCost(client, cleared)).toBeNull();
    });

    it("reports zero repairable rows once both populations are drained", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");
      await seedSession(client, seed, { storedCost: null, rollupCost: 0.5 });
      await seedSession(client, seed, { storedCost: 0, rollupCost: 0.5 });
      await seedSession(client, seed, { storedCost: 0, rollupCost: 0 });

      expect(await countArmOne(client)).toBeGreaterThanOrEqual(2);
      expect(await countArmTwo(client)).toBeGreaterThanOrEqual(1);

      await client.query(shippedMigrationSql());

      expect(await countArmOne(client)).toBe(0);
      expect(await countArmTwo(client)).toBe(0);
    });

    it("arm 1 aborts above the ceiling, leaving every row where it was", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");
      await client.query(shippedMigrationSql());

      const sessions: string[] = [];
      for (let index = 0; index <= TEST_CEILING; index += 1) {
        sessions.push(
          await seedSession(client, seed, {
            storedCost: index === 0 ? null : 0,
            rollupCost: 0.5,
          })
        );
      }
      expect(sessions).toHaveLength(TEST_CEILING + 1);
      expect(await countArmOne(client)).toBe(TEST_CEILING + 1);

      await client.query("SAVEPOINT before_guard");
      await expect(
        client.query(migrationWithCeiling(TEST_CEILING))
      ).rejects.toThrow(ARM_1_RAISE_RE);
      await client.query("ROLLBACK TO SAVEPOINT before_guard");

      expect(await readCost(client, sessions[0])).toBeNull();
      for (const session of sessions.slice(1)) {
        expect(await readCost(client, session)).toBe("0.000000");
      }
      expect(await countArmOne(client)).toBe(TEST_CEILING + 1);
    });

    it("arm 2 aborts above the ceiling, leaving every row where it was", async () => {
      const seed = await seedSessionDetailParents(client, "iss8517");
      await client.query(shippedMigrationSql());

      const sessions: string[] = [];
      for (let index = 0; index <= TEST_CEILING; index += 1) {
        sessions.push(
          await seedSession(client, seed, { storedCost: 0, rollupCost: 0 })
        );
      }
      expect(sessions).toHaveLength(TEST_CEILING + 1);
      expect(await countArmOne(client)).toBe(0);
      expect(await countArmTwo(client)).toBe(TEST_CEILING + 1);

      await client.query("SAVEPOINT before_guard");
      await expect(
        client.query(migrationWithCeiling(TEST_CEILING))
      ).rejects.toThrow(ARM_2_RAISE_RE);
      await client.query("ROLLBACK TO SAVEPOINT before_guard");

      for (const session of sessions) {
        expect(await readCost(client, session)).toBe("0.000000");
      }
      expect(await countArmTwo(client)).toBe(TEST_CEILING + 1);
    });
  }
);

async function seedSession(
  client: Client,
  seed: SessionDetailSeed,
  costs: {
    storedCost: number | null;
    rollupCost: number | null;
    rollupCacheReadTokens?: number;
    tokenUsageRows?: number;
  }
): Promise<string> {
  const artifactId = randomUUID();

  await client.query(
    `INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at)
     VALUES ($1, $2, 'SESSION', 'iss8517', 'active', now(), now())`,
    [artifactId, seed.organizationId]
  );
  await client.query(
    `INSERT INTO session_detail (
       artifact_id, compute_target_id, external_session_id,
       session_started_at, session_updated_at, last_activity_at, updated_at,
       estimated_cost
     ) VALUES ($1, $2, $3, now(), now(), now(), now(), $4)`,
    [artifactId, seed.computeTargetId, `ext-${artifactId}`, costs.storedCost]
  );

  if (costs.rollupCost !== null) {
    await client.query(
      `INSERT INTO agent_session_usage_rollups (
         artifact_id, estimated_cost, cache_read_tokens, updated_at
       ) VALUES ($1, $2, $3, now())`,
      [artifactId, costs.rollupCost, costs.rollupCacheReadTokens ?? 0]
    );
  }

  for (let index = 0; index < (costs.tokenUsageRows ?? 0); index += 1) {
    await client.query(
      `INSERT INTO agent_session_token_usage (
         id, agent_session_id, model, estimated_cost, updated_at
       ) VALUES ($1, $2, $3, 0, now())`,
      [randomUUID(), artifactId, `model-${index}`]
    );
  }

  return artifactId;
}

async function readCost(
  client: Client,
  artifactId: string
): Promise<string | null> {
  const { rows } = await client.query<{ estimated_cost: string | null }>(
    "SELECT estimated_cost FROM session_detail WHERE artifact_id = $1",
    [artifactId]
  );
  if (rows.length !== 1) {
    throw new Error(
      `expected exactly one session_detail row for ${artifactId}, found ${rows.length}`
    );
  }
  return rows[0].estimated_cost;
}

async function readUpdatedAt(
  client: Client,
  artifactId: string
): Promise<Date> {
  const { rows } = await client.query<{ updated_at: Date }>(
    "SELECT updated_at FROM session_detail WHERE artifact_id = $1",
    [artifactId]
  );
  if (rows.length !== 1) {
    throw new Error(
      `expected exactly one session_detail row for ${artifactId}, found ${rows.length}`
    );
  }
  return rows[0].updated_at;
}

async function countArmOne(client: Client): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM session_detail AS s
       JOIN agent_session_usage_rollups AS r
         ON r.artifact_id = s.artifact_id
      WHERE r.estimated_cost > 0
        AND (s.estimated_cost IS NULL OR s.estimated_cost = 0)
        AND s.estimated_cost IS DISTINCT FROM r.estimated_cost`
  );
  return Number(rows[0].count);
}

async function countArmTwo(client: Client): Promise<number> {
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM session_detail AS s
      WHERE s.estimated_cost = 0
        AND NOT EXISTS (
          SELECT 1 FROM agent_session_token_usage AS u
           WHERE u.agent_session_id = s.artifact_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM agent_session_usage_rollups AS r
           WHERE r.artifact_id = s.artifact_id
             AND (r.estimated_cost > 0
                  OR r.input_tokens + r.output_tokens
                     + r.cache_read_tokens + r.cache_write_tokens > 0)
        )`
  );
  return Number(rows[0].count);
}
