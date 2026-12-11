import { createClient } from "@libsql/client";
import { TERMINAL_SESSION_STATUSES } from "@repo/api/src/types/session-status.ts";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

const TERMINAL_STATUSES = [...TERMINAL_SESSION_STATUSES];

const STALE_REVISION = 0;

const POLL_INTERVAL_MS = 500;

export async function waitForTerminalSessions(
  userDataDir: string,
  minCount: number,
  timeoutMs: number
): Promise<number> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, timeoutMs);
    const deadline = Date.now() + timeoutMs;
    const placeholders = TERMINAL_STATUSES.map(() => "?").join(", ");
    let seen = 0;
    while (Date.now() < deadline) {
      const result = await client.execute({
        sql: `SELECT COUNT(*) AS n FROM sessions WHERE status IN (${placeholders})`,
        args: TERMINAL_STATUSES,
      });
      seen = Number(result.rows[0]?.n ?? 0);
      if (seen >= minCount) {
        return seen;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error(
      `timed out after ${timeoutMs}ms waiting for ${minCount} terminal sessions (saw ${seen})`
    );
  } finally {
    client.close();
  }
}

export async function staleTerminalSessionRevisions(
  userDataDir: string,
  timeoutMs: number = SEED_SCHEMA_TIMEOUT_MS
): Promise<number> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, timeoutMs);
    const placeholders = TERMINAL_STATUSES.map(() => "?").join(", ");
    const result = await client.execute({
      sql: `UPDATE sessions SET data_revision = ?
            WHERE status IN (${placeholders})`,
      args: [STALE_REVISION, ...TERMINAL_STATUSES],
    });
    return Number(result.rowsAffected);
  } finally {
    client.close();
  }
}
