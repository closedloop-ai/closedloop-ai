import {
  TranscriptSyncClass,
  TranscriptSyncStatus,
} from "../../../src/shared/transcript-sync-status-contract.js";
import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  type SeedClient,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

const TRANSCRIPT_SYNC_TABLE = "transcript_sync_state";

const MAIN_FILE_KEY = "main";
const CLAUDE_SOURCE_HARNESS = "claude";

export const SOURCE_GONE_LAST_ERROR =
  "skipped: local transcript source gone after 3 attempt(s) (source_gone)";

export type DeadTranscriptSeed = {
  externalSessionId: string;
  sourcePath: string;
};

export async function waitForTranscriptSyncSchema(
  userDataDir: string
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    await waitForMigrationsApplied(client, SEED_SCHEMA_TIMEOUT_MS);
  } finally {
    client.close();
  }
}

export async function seedDeadTranscriptSyncRow(
  userDataDir: string,
  seed: DeadTranscriptSeed
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, SEED_SCHEMA_TIMEOUT_MS);
    const now = new Date(0).toISOString();
    await client.execute({
      sql: `INSERT INTO ${TRANSCRIPT_SYNC_TABLE} (
              external_session_id, file_key, source_harness, source_path,
              source_path_hash, synced_byte_offset, status, sync_class,
              retry_count, missing_source_count, last_error,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, 3, ?, ?, ?)`,
      args: [
        seed.externalSessionId,
        MAIN_FILE_KEY,
        CLAUDE_SOURCE_HARNESS,
        seed.sourcePath,
        `hash-${seed.externalSessionId}`,
        TranscriptSyncStatus.Dead,
        TranscriptSyncClass.Backfill,
        SOURCE_GONE_LAST_ERROR,
        now,
        now,
      ],
    });
  } finally {
    client.close();
  }
}

export async function countTranscriptSyncRowsByStatus(
  userDataDir: string,
  status: TranscriptSyncStatus
): Promise<number> {
  const client: SeedClient = openSeedClient(userDataDir);
  try {
    const rs = await client.execute({
      sql: `SELECT COUNT(*) AS n FROM ${TRANSCRIPT_SYNC_TABLE} WHERE status = ?`,
      args: [status],
    });
    return Number(rs.rows[0]?.n ?? 0);
  } finally {
    client.close();
  }
}
