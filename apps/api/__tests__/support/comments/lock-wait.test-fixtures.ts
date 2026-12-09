import { type TransactionClient, withDb } from "@repo/database";

export const PendingCallState = {
  Settled: "settled",
  Blocked: "blocked",
} as const;
export type PendingCallState =
  (typeof PendingCallState)[keyof typeof PendingCallState];

const SETTLE_BOUND_MS = 10_000;
const POLL_INTERVAL_MS = 25;

export async function backendPid(
  tx: Pick<TransactionClient, "$queryRaw">
): Promise<number> {
  const rows = await tx.$queryRaw<{ pid: number }[]>`
    SELECT pg_backend_pid() AS pid
  `;
  const pid = rows[0]?.pid;
  if (pid === undefined) {
    throw new Error("pg_backend_pid returned no row");
  }
  return pid;
}

async function isBlockingAnyone(holderPid: number): Promise<boolean> {
  const rows = await withDb(
    (db) => db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting
      FROM pg_stat_activity
      WHERE ${holderPid}::int = ANY(pg_blocking_pids(pid))
    `
  );
  return (rows[0]?.waiting ?? 0) > 0;
}

export async function untilSettledOrBlockedBy(
  pending: Promise<unknown>,
  holderPid: number
): Promise<PendingCallState> {
  let settled = false;
  pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  const deadline = Date.now() + SETTLE_BOUND_MS;
  while (Date.now() < deadline) {
    if (settled) {
      return PendingCallState.Settled;
    }
    if (await isBlockingAnyone(holderPid)) {
      return PendingCallState.Blocked;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error("the call neither finished nor queued behind the holder");
}
