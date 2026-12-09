import type { Prisma } from "./generated/client.js";

export async function bumpSessionsUpdatedAt(
  tx: Prisma.TransactionClient,
  ids: string[],
  now: string
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const placeholders = ids.map((_, i) => `$${i + 2}`).join(", ");
  await tx.$executeRawUnsafe(
    `UPDATE sessions SET updated_at = $1 WHERE id IN (${placeholders})`,
    now,
    ...ids
  );
}

export function chunkWatermark(now: string, chunkIndex: number): string {
  if (chunkIndex === 0) {
    return now;
  }
  return new Date(new Date(now).getTime() + chunkIndex).toISOString();
}

export async function advanceSessionSyncWatermark(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe" | "$queryRawUnsafe">,
  sessionId: string,
  now: string
): Promise<boolean> {
  const target = await readSessionSyncWatermarkTarget(tx, sessionId, now);
  if (target === null) {
    return false;
  }
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET updated_at = $1 WHERE id = $2",
    target,
    sessionId
  );
  return true;
}

export function sessionSyncWatermarkTarget(
  now: string,
  storedUpdatedAt: string | null
): string | null {
  if (storedUpdatedAt === null || storedUpdatedAt < now) {
    return now;
  }
  return orderableSuccessor(storedUpdatedAt);
}

function orderableSuccessor(storedUpdatedAt: string): string | null {
  let successor: string;
  try {
    successor = chunkWatermark(storedUpdatedAt, 1);
  } catch {
    return null;
  }
  return successor > storedUpdatedAt ? successor : null;
}

export async function readSessionSyncWatermarkTarget(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  sessionId: string,
  now: string
): Promise<string | null> {
  const rows = await tx.$queryRawUnsafe<{ updated_at: string | null }[]>(
    "SELECT updated_at FROM sessions WHERE id = $1",
    sessionId
  );
  if (rows.length === 0) {
    return null;
  }
  return sessionSyncWatermarkTarget(now, rows[0]?.updated_at ?? null);
}

export function createSyncWatermarkClock(
  readNowMs: () => number = Date.now
): () => string {
  let lastMs = 0;
  return () => {
    const fresh = readNowMs();
    lastMs = fresh > lastMs ? fresh : lastMs + 1;
    return new Date(lastMs).toISOString();
  };
}
