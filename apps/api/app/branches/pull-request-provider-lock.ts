import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { TransactionClient } from "@repo/database";
import { AGENT_SESSION_UPSERT_TX_TIMEOUT_MS } from "@/app/agent-sessions/service/ingest-work-budget";

export type PullRequestProviderLockIdentity = {
  organizationId: string;
  repositoryFullName: string;
  number: number;
};

export async function acquirePullRequestProviderIdentityLocksInTransaction(
  tx: Pick<TransactionClient, "$executeRaw">,
  identities: readonly PullRequestProviderLockIdentity[]
): Promise<void> {
  const keys = [
    ...new Set(
      identities.map((identity) => pullRequestProviderLockKey(identity))
    ),
  ].sort();
  if (keys.length === 0) {
    return;
  }
  if (keys.length === 1) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${keys[0]}, 0::bigint))`;
    return;
  }
  await tx.$executeRaw`SELECT advisory_xact_lock_text_keys_in_order(${keys}::text[])`;
}

export function acquirePullRequestProviderIdentityLockInTransaction(
  tx: Pick<TransactionClient, "$executeRaw">,
  identity: PullRequestProviderLockIdentity
): Promise<void> {
  return acquirePullRequestProviderIdentityLocksInTransaction(tx, [identity]);
}

export function pullRequestProviderLockKey(
  identity: PullRequestProviderLockIdentity
): string {
  return `iss-6980:pull-request-provider:${identity.organizationId}:${normalizeRepoFullName(identity.repositoryFullName)}#${identity.number}`;
}

const PROVIDER_LOCK_WAITER_WORK_MS = 5000;

const BACKFILL_PROJECTION_TX_TIMEOUT_MS = 30_000;

export const pullRequestProviderLockHolderTxOptions = {
  maxWait: 5000,
  timeout: Math.max(
    AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
    BACKFILL_PROJECTION_TX_TIMEOUT_MS
  ),
} as const;

export const pullRequestProviderLockTxOptions = {
  maxWait: 5000,
  timeout:
    pullRequestProviderLockHolderTxOptions.timeout +
    PROVIDER_LOCK_WAITER_WORK_MS,
} as const;
