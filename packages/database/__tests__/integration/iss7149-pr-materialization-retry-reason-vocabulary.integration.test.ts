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

const DATABASE_URL = process.env.DATABASE_URL;

const CHECK_VIOLATION_SQLSTATE = "23514";

const REASON_CONSTRAINT = "pr_materialization_retries_reason_check";

const ADDED_REASONS = [
  "provider_delay_out_of_policy",
  "retry_horizon_exceeded",
] as const;

const BASELINE_REASON = "attempts_exhausted";

const UNDECLARED_REASON = "provider_delay_out_of_bounds";

describe.skipIf(!DATABASE_URL)(
  "ISS-7149 pr_materialization_retries reason vocabulary",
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
      await client.query(
        `ALTER TABLE "pr_materialization_retries"
           DROP CONSTRAINT "pr_materialization_retries_organization_id_fkey",
           DROP CONSTRAINT "pr_materialization_retries_loop_id_fkey",
           DROP CONSTRAINT "pr_materialization_retries_source_artifact_id_fkey",
           DROP CONSTRAINT "pr_materialization_retries_base_repository_id_fkey"`
      );
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it.each([...ADDED_REASONS])(
      "stores %s, which the baseline vocabulary had no member for",
      async (reason) => {
        await expect(insertWithReason(client, reason)).resolves.toBe(reason);
      }
    );

    it("still stores a reason the baseline already accepted", async () => {
      await expect(insertWithReason(client, BASELINE_REASON)).resolves.toBe(
        BASELINE_REASON
      );
    });

    it("still stores a null reason, which both vocabularies accept", async () => {
      await expect(insertWithReason(client, null)).resolves.toBeNull();
    });

    it("refuses an undeclared reason with a check violation", async () => {
      const error = await insertWithReason(client, UNDECLARED_REASON).then(
        () => {
          throw new Error(
            `Expected ${UNDECLARED_REASON} to violate ${REASON_CONSTRAINT}`
          );
        },
        (rejection: unknown) => rejection
      );

      expect(sqlErrorCode(error)).toBe(CHECK_VIOLATION_SQLSTATE);
      expect(sqlErrorConstraint(error)).toBe(REASON_CONSTRAINT);
    });
  }
);

async function insertWithReason(
  client: Client,
  reason: string | null
): Promise<string | null> {
  const result = await client.query<{ reason: string | null }>(
    `INSERT INTO "pr_materialization_retries"
       ("id", "organization_id", "loop_id", "source_artifact_id",
        "base_repository_id", "pull_request_number", "reason", "updated_at")
     VALUES ($1, $2, $3, $4, $5, 42, $6, now())
     RETURNING "reason"`,
    [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      reason,
    ]
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("Expected the insert to return its stored row");
  }
  return row.reason;
}

function sqlErrorCode(error: unknown): string | undefined {
  return readStringField(error, "code");
}

function sqlErrorConstraint(error: unknown): string | undefined {
  return readStringField(error, "constraint");
}

function readStringField(error: unknown, field: string): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[field];
  return typeof value === "string" ? value : undefined;
}
