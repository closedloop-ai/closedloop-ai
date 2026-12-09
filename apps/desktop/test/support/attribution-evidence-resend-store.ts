import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AgentSessionSyncClass } from "../../src/main/agent-sync/agent-session-sync-contract.js";
import { buildAgentSessionSyncSourceKey } from "../../src/main/agent-sync/agent-session-sync-source.js";
import type { OutboxStatus } from "../../src/shared/sync-lane-contract.js";
import { openTestDb } from "../agent-db-test-utils.js";

export type Db = Awaited<ReturnType<typeof openTestDb>>;

export const SOURCE_KEY = buildAgentSessionSyncSourceKey("target-iss13483");
export const PASS_NOW = "2026-11-01T12:10:00.000Z";
const LANE_TOP_UPDATED_AT = "2026-11-01T12:05:00.000Z";
const DEFAULT_DIGEST = "digest";

export type Seed = {
  id: string;
  dataRevision: number;
  updatedAt: string;
  withEvidence: boolean;
  digest?: string;
};

export async function withStore(
  input: { seeds: Seed[]; laneSynced: boolean },
  run: (db: Db) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss13483-resend-"));
  const db = await openTestDb(dir);
  try {
    for (const seed of input.seeds) {
      await db.run(
        "INSERT INTO sessions (id, status, data_revision, updated_at, last_activity_at) VALUES ($1, $2, $3, $4, $4)",
        seed.id,
        SESSION_STATUS.INACTIVE,
        seed.dataRevision,
        seed.updatedAt
      );
      if (seed.withEvidence) {
        await setEvidenceDigest(db, seed.id, seed.digest ?? DEFAULT_DIGEST);
      }
    }
    if (input.laneSynced) {
      await db.syncSource.advanceSyncState?.(SOURCE_KEY, {
        observedTopUpdatedAt: LANE_TOP_UPDATED_AT,
        observedIdsAtTopUpdatedAt: [],
        deadLetteredIds: [],
      });
    }
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function setEvidenceDigest(
  db: Db,
  sessionId: string,
  digest: string
): Promise<void> {
  await db.run(
    "INSERT INTO session_operation_claims (session_id, extractor_version, digest, coverage, claims, updated_at) VALUES ($1, 1, $2, '{}', '[]', $3) ON CONFLICT(session_id) DO UPDATE SET digest = excluded.digest",
    sessionId,
    digest,
    PASS_NOW
  );
}

export async function outboxRows(
  db: Db
): Promise<{ id: string; key: string; status: string; syncClass: string }[]> {
  const rows = await db.prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        external_session_id: string;
        source_key: string;
        status: string;
        sync_class: string;
      }[]
    >(
      "SELECT external_session_id, source_key, status, sync_class FROM agent_session_sync_outbox ORDER BY external_session_id"
    )
  );
  return rows.map((row) => ({
    id: row.external_session_id,
    key: row.source_key,
    status: row.status,
    syncClass: row.sync_class,
  }));
}

export async function seedOutboxRow(
  db: Db,
  input: { id: string; status: OutboxStatus; sourceKey?: string }
): Promise<void> {
  await db.run(
    "INSERT INTO agent_session_sync_outbox (source_key, external_session_id, status, sync_class, attempt_count, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, $5, $5)",
    input.sourceKey ?? SOURCE_KEY,
    input.id,
    input.status,
    AgentSessionSyncClass.Backfill,
    PASS_NOW
  );
}

export async function ackOutboxRows(db: Db, ids: string[]): Promise<void> {
  for (const id of ids) {
    await db.run(
      "DELETE FROM agent_session_sync_outbox WHERE source_key = $1 AND external_session_id = $2",
      SOURCE_KEY,
      id
    );
  }
}

export function clockAt(iso: string): () => Date {
  return () => new Date(iso);
}
