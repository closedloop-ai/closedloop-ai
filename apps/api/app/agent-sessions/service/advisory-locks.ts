import type { TransactionClient } from "@repo/database";
import {
  type IndexKeyOrigin,
  indexKeyLookupCandidates,
} from "@/lib/index-key-lookup";

export async function acquireSessionAdvisoryLocks(
  tx: TransactionClient,
  externalSessionId: string,
  origin: IndexKeyOrigin
): Promise<void> {
  for (const key of sessionAdvisoryLockKeys(externalSessionId, origin)) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0::bigint))`;
  }
}

export async function acquireSessionArtifactLinksAdvisoryLock(
  tx: Pick<TransactionClient, "$executeRaw">,
  input: {
    organizationId: string;
    sessionArtifactId: string;
  }
): Promise<void> {
  const sessionIdentity = `iss-6980:session-artifact-links:${input.organizationId}:${input.sessionArtifactId}`;
  const held = sessionLinkLocksHeldByTransaction.get(tx);
  if (held?.has(sessionIdentity)) {
    return;
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sessionIdentity}, 0::bigint))`;
  if (held) {
    held.add(sessionIdentity);
  } else {
    sessionLinkLocksHeldByTransaction.set(tx, new Set([sessionIdentity]));
  }
}

export async function tryAcquireSessionAdvisoryLocks(
  tx: TransactionClient,
  externalSessionId: string,
  origin: IndexKeyOrigin
): Promise<boolean> {
  for (const key of sessionAdvisoryLockKeys(externalSessionId, origin)) {
    const legacy = await tx.$queryRaw<
      Array<{ acquired: boolean }>
    >`SELECT pg_try_advisory_xact_lock(hashtext(${key})) AS acquired`;
    if (legacy[0]?.acquired !== true) {
      return false;
    }
    const current = await tx.$queryRaw<
      Array<{ acquired: boolean }>
    >`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0::bigint)) AS acquired`;
    if (current[0]?.acquired !== true) {
      return false;
    }
  }
  return true;
}

function sessionAdvisoryLockKeys(
  externalSessionId: string,
  origin: IndexKeyOrigin
): string[] {
  return [...indexKeyLookupCandidates(externalSessionId, origin)].sort();
}

const sessionLinkLocksHeldByTransaction = new WeakMap<object, Set<string>>();

/**
 * ISS-14750: serializes one Session's component-invocation writers, which read
 * the session's generations and then write them. It replaces a `FOR UPDATE` on
 * the `session_detail` row, which the session slice also writes, both directly
 * and through the `artifacts` list-columns trigger, so a slow invocation
 * transaction held that slice for up to its whole deadline. The slice never
 * takes this key.
 */
export async function acquireSessionInvocationWritersAdvisoryLock(
  tx: Pick<TransactionClient, "$executeRaw">,
  sessionArtifactId: string
): Promise<void> {
  const identity = `iss-14750:session-invocation-writers:${sessionArtifactId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0::bigint))`;
}
