import type { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

export const BILLING_SEED_T0 = "2026-06-01T00:00:00.000Z";
export const BILLING_SEED_T1 = "2026-06-01T01:00:00.000Z";

export const BILLING_SEED_HARNESS = "copilot";

export const BILLING_SEED_RESOLVED_MODE = "copilot_seat";

export type BillingSeedDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

export type LegacyUnknownBillingSeed = {
  sessionId: string;
  artifactId: string;
  identityKey: string;
  linkId: string;
  branchName: string;
  costUsd?: number;
  model?: string;
  repoFullName?: string;
};

export async function seedLegacyUnknownBillingSession(
  db: BillingSeedDb,
  seed: LegacyUnknownBillingSeed
): Promise<void> {
  const model = seed.model ?? "gpt-4o";
  const costUsd = seed.costUsd ?? null;
  await db.run(
    `INSERT INTO sessions (id, status, started_at, ended_at, updated_at, last_activity_at, billing_mode, harness)
     VALUES ($1, 'completed', $2, $3, $3, $3, 'unknown', $4)`,
    seed.sessionId,
    BILLING_SEED_T0,
    BILLING_SEED_T1,
    BILLING_SEED_HARNESS
  );
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
     VALUES ($1, $2, 'branch', $3, $4, $5, $5)`,
    seed.artifactId,
    seed.identityKey,
    seed.repoFullName ?? "acme/web",
    seed.branchName,
    BILLING_SEED_T0
  );
  await db.run(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence,
        is_primary, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'created', 'git_push', 'e', 1, 7, $4, $4)`,
    seed.linkId,
    seed.sessionId,
    seed.artifactId,
    BILLING_SEED_T0
  );
  await db.run(
    `INSERT INTO token_usage
       (session_id, model, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, cost_usd_estimated)
     VALUES ($1, $2, 300, 100, 10, 5, $3)`,
    seed.sessionId,
    model,
    costUsd
  );
  await db.run(
    `INSERT INTO token_events
       (session_id, model, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, created_at, cost_usd_estimated)
     VALUES ($1, $2, 300, 100, 10, 5, $3, $4)`,
    seed.sessionId,
    model,
    BILLING_SEED_T0,
    costUsd
  );
}
