import { keys } from "@repo/database/keys";
import { Client } from "pg";

const LOCK_HOLDER_APPLICATION_NAME = "settings-row-lock-holder";
const MAX_CONTENTION_POLLS = 500;

export type OrganizationRowLockHolder = {
  waitUntilContended(): Promise<void>;
  commitAfter(releaseAt: Date): Promise<void>;
  dispose(): Promise<void>;
};

export async function holdOrganizationRowLock(
  organizationId: string,
  competingUpdatedAt: Date,
  subject = "the production settings write"
): Promise<OrganizationRowLockHolder> {
  const databaseUrl = keys().DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for the organization row lock");
  }

  const client = new Client({ connectionString: databaseUrl });
  let backendPid: number;
  try {
    await client.connect();
    await client.query(
      `SET application_name = '${LOCK_HOLDER_APPLICATION_NAME}'`
    );
    const pid = await client.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid"
    );
    const readPid = pid.rows[0]?.pid;
    if (readPid === undefined) {
      throw new Error("could not read the row-lock holder's backend pid");
    }
    backendPid = readPid;
    await client.query("BEGIN");
    await client.query(
      `UPDATE organizations
       SET updated_at = $1::timestamp
       WHERE id = $2::uuid`,
      [competingUpdatedAt.toISOString(), organizationId]
    );
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }

  let settled = false;

  return {
    async waitUntilContended() {
      for (let attempt = 0; attempt < MAX_CONTENTION_POLLS; attempt += 1) {
        const result = await client.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1
             FROM pg_stat_activity a
             WHERE a.datname = current_database()
               AND a.pid <> $1::int
               AND $1::int = ANY(pg_blocking_pids(a.pid))
           ) AS waiting`,
          [backendPid]
        );
        if (result.rows[0]?.waiting) {
          return;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 5);
        });
      }
      throw new Error(`${subject} never blocked on the organizations row lock`);
    },
    async commitAfter(releaseAt: Date) {
      const remainingMs = releaseAt.getTime() - Date.now();
      if (remainingMs > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, remainingMs);
        });
      }
      await client.query("COMMIT");
      settled = true;
    },
    async dispose() {
      try {
        if (!settled) {
          await client.query("ROLLBACK");
          settled = true;
        }
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
