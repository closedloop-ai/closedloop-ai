import type { TransactionClient } from "@repo/database";

const TWIN_REFERENCE_LOCK_NAMESPACE = 9002;

export async function acquireTwinReferenceWriterLock(
  tx: Pick<TransactionClient, "$executeRaw">,
  organizationId: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${TWIN_REFERENCE_LOCK_NAMESPACE}::int4, hashtext(${organizationId}::text))`;
}

export async function tryAcquireTwinSweepLock(
  tx: Pick<TransactionClient, "$queryRaw">,
  organizationId: string
): Promise<boolean> {
  const rows = await tx.$queryRaw<
    Array<{ acquired: boolean }>
  >`SELECT pg_try_advisory_xact_lock(${TWIN_REFERENCE_LOCK_NAMESPACE}::int4, hashtext(${organizationId}::text)) AS acquired`;
  return rows[0]?.acquired === true;
}
