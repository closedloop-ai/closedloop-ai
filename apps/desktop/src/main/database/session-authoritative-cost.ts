import type { Prisma } from "./generated/client.js";
import { advanceSessionSyncWatermark } from "./session-sync-watermark.js";

export const SESSION_AUTHORITATIVE_COST_ROLLUP_SQL = `UPDATE sessions
   SET authoritative_cost_usd = (
     SELECT SUM(cost_usd)
     FROM claude_code_cost_event
     WHERE session_id = sessions.id
   )
   WHERE id = $1
     AND (
       SELECT SUM(cost_usd)
       FROM claude_code_cost_event
       WHERE session_id = sessions.id
     ) IS NOT authoritative_cost_usd`;

export async function rollUpSessionAuthoritativeCost(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe" | "$queryRawUnsafe">,
  sessionId: string,
  now: string
): Promise<void> {
  const changedRows = await tx.$executeRawUnsafe(
    SESSION_AUTHORITATIVE_COST_ROLLUP_SQL,
    sessionId
  );
  if (changedRows > 0) {
    await advanceSessionSyncWatermark(tx, sessionId, now);
  }
}

export function distinctCostEventSessionIds(
  events: readonly { readonly sessionId: string }[]
): string[] {
  return [...new Set(events.map((event) => event.sessionId))];
}
