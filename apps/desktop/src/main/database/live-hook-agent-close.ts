import { DESKTOP_AGENT_STATUS } from "./db-constants.js";
import type { Prisma } from "./generated/client.js";

export async function closeNonTerminalAgents(
  tx: Prisma.TransactionClient,
  sessionId: string,
  mainStatus: string,
  now: string
): Promise<void> {
  const stillRunning = `status NOT IN ('${DESKTOP_AGENT_STATUS.COMPLETED}', '${DESKTOP_AGENT_STATUS.ERROR}')`;
  await tx.$executeRawUnsafe(
    `UPDATE agents SET status = '${DESKTOP_AGENT_STATUS.COMPLETED}', ended_at = $1, updated_at = $1 WHERE session_id = $2 AND COALESCE(type, '') != 'main' AND ${stillRunning}`,
    now,
    sessionId
  );
  await tx.$executeRawUnsafe(
    `UPDATE agents SET status = $1, ended_at = $2, updated_at = $2 WHERE session_id = $3 AND type = 'main' AND ${stillRunning}`,
    mainStatus,
    now,
    sessionId
  );
}
