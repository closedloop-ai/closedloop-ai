import {
  classifyStaleRow,
  StaleRowAdmission,
} from "../collectors/engine/data-revision.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import { CodexOtelTokenUsageSource } from "../otel/codex-otel-contract.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import type { Prisma } from "./generated/client.js";
import type { createSqliteTokenUsageStore } from "./read-stores.js";
import type { SessionIdentityProvider } from "./session-owner-identity.js";
import { advanceSessionSyncWatermark } from "./session-sync-watermark.js";
import { computeSyncedChildRowFingerprint } from "./synced-child-row-fingerprint.js";
import { importSessionWithTx } from "./write-core.js";
import { mainAgentId } from "./write-core-main-agent-spine.js";

export type RebuildSessionResult = {
  rebuilt: boolean;
  activeRace: boolean;
  needsResync?: boolean;
};

export type RebuildSessionTxDeps = {
  session: NormalizedSession;
  harness: Harness;
  parsePolicy: ParsePolicy;
  hasRowDigest: boolean;
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>;
  detectBillingMode: (harness: string, model?: string | null) => string;
  getUserIdentity?: SessionIdentityProvider;
  log: (message: string) => void;
  now: () => string;
  projectionRevision?: string | null;
};

export async function runRebuildSessionTransaction(
  tx: Prisma.TransactionClient,
  deps: RebuildSessionTxDeps
): Promise<RebuildSessionResult> {
  const { session, harness, hasRowDigest, tokenUsage, detectBillingMode, log } =
    deps;
  const current = await tx.session.findUnique({
    where: { id: session.sessionId },
    select: { status: true, lastActivityAt: true },
  });
  if (
    current &&
    classifyStaleRow(current, new Date(deps.now())) ===
      StaleRowAdmission.LiveCapture
  ) {
    await releaseProjectionCandidate(tx, session.sessionId, deps);
    return { rebuilt: false, activeRace: true };
  }
  const tokenBaselineRows = await tx.$queryRawUnsafe<
    {
      model: string;
      baseline_input: bigint | number;
      baseline_output: bigint | number;
      baseline_cache_read: bigint | number;
      baseline_cache_write: bigint | number;
    }[]
  >(
    `SELECT model, baseline_input, baseline_output, baseline_cache_read, baseline_cache_write
       FROM token_usage
      WHERE session_id = $1 AND usage_source = $2
        AND (baseline_input > 0 OR baseline_output > 0
             OR baseline_cache_read > 0 OR baseline_cache_write > 0)`,
    session.sessionId,
    CodexOtelTokenUsageSource.JsonlParser
  );
  const pullRequestPreservedRows = await tx.$queryRawUnsafe<
    {
      id: string;
      created_at: string | null;
      observed_at: string | null;
      closed_at: string | null;
      opened_at: string | null;
    }[]
  >(
    `SELECT id, created_at, observed_at, closed_at, opened_at
       FROM pull_requests WHERE session_id = $1`,
    session.sessionId
  );
  const pullRequestPreserved = new Map(
    pullRequestPreservedRows.map((row) => [
      row.id,
      {
        createdAt: row.created_at,
        observedAt: row.observed_at,
        closedAt: row.closed_at,
        openedAt: row.opened_at,
      },
    ])
  );
  const childFingerprintBefore = await computeSyncedChildRowFingerprint(
    tx,
    session.sessionId,
    hasRowDigest
  );
  const lastActivityAtBefore = await readSessionLastActivityAt(
    tx,
    session.sessionId
  );
  await tx.$executeRawUnsafe(
    "DELETE FROM agents WHERE session_id = $1 AND id = $2",
    session.sessionId,
    mainAgentId(session.sessionId)
  );
  await tx.$executeRawUnsafe(
    "DELETE FROM pull_requests WHERE session_id = $1",
    session.sessionId
  );
  await tx.$executeRawUnsafe(
    "DELETE FROM artifact_link_backfill_seen WHERE session_id = $1",
    session.sessionId
  );
  await tx.activitySegmentBackfillSeen.deleteMany({
    where: { sessionId: session.sessionId },
  });
  const importResult = await importSessionWithTx(
    tx,
    tokenUsage,
    { detectBillingMode, getUserIdentity: deps.getUserIdentity, log },
    session,
    harness,
    deps.now(),
    deps.parsePolicy,
    pullRequestPreserved
  );
  for (const baseline of tokenBaselineRows) {
    await tx.$executeRawUnsafe(
      `UPDATE token_usage
          SET baseline_input = $1, baseline_output = $2,
              baseline_cache_read = $3, baseline_cache_write = $4
        WHERE session_id = $5 AND model = $6 AND usage_source = $7`,
      baseline.baseline_input,
      baseline.baseline_output,
      baseline.baseline_cache_read,
      baseline.baseline_cache_write,
      session.sessionId,
      baseline.model,
      CodexOtelTokenUsageSource.JsonlParser
    );
  }
  await tx.$executeRawUnsafe(
    `UPDATE pull_requests SET branch_name = (
       SELECT a.branch_name FROM artifacts a
       WHERE a.kind = 'pull_request'
         AND a.repo_full_name = pull_requests.repo_full_name
         AND a.pr_number = pull_requests.pr_number
         AND a.branch_name IS NOT NULL
       LIMIT 1
     )
     WHERE session_id = $1
       AND branch_name IS NULL
       AND EXISTS (
         SELECT 1 FROM artifacts a
         WHERE a.kind = 'pull_request'
           AND a.repo_full_name = pull_requests.repo_full_name
           AND a.pr_number = pull_requests.pr_number
           AND a.branch_name IS NOT NULL
       )`,
    session.sessionId
  );
  const childFingerprintAfter = await computeSyncedChildRowFingerprint(
    tx,
    session.sessionId,
    hasRowDigest
  );
  const childRowsChanged = childFingerprintAfter !== childFingerprintBefore;
  const lastActivityAtChanged =
    (await readSessionLastActivityAt(tx, session.sessionId)) !==
    lastActivityAtBefore;
  const contentChanged =
    importResult.sessionDataChanged === true ||
    childRowsChanged ||
    lastActivityAtChanged;
  if (contentChanged && importResult.sessionDataChanged !== true) {
    await advanceSessionSyncWatermark(tx, session.sessionId, deps.now());
  }
  await stampProjectionKnownGood(tx, session.sessionId, deps);
  return {
    rebuilt: true,
    activeRace: false,
    needsResync: contentChanged || importResult.createdAtChanged === true,
  };
}

async function readSessionLastActivityAt(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<string | null> {
  const rows = await tx.$queryRawUnsafe<{ last_activity_at: string | null }[]>(
    "SELECT last_activity_at FROM sessions WHERE id = $1",
    sessionId
  );
  return rows[0]?.last_activity_at ?? null;
}

async function stampProjectionKnownGood(
  tx: Prisma.TransactionClient,
  sessionId: string,
  deps: RebuildSessionTxDeps
): Promise<void> {
  if (!deps.projectionRevision) {
    return;
  }
  await tx.$executeRawUnsafe(
    `UPDATE sessions
        SET projection_known_good_revision = $1,
            projection_candidate_revision = NULL
      WHERE id = $2`,
    deps.projectionRevision,
    sessionId
  );
}

async function releaseProjectionCandidate(
  tx: Prisma.TransactionClient,
  sessionId: string,
  deps: RebuildSessionTxDeps
): Promise<void> {
  if (!deps.projectionRevision) {
    return;
  }
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET projection_candidate_revision = NULL WHERE id = $1",
    sessionId
  );
}
