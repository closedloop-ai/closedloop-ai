import type { Prisma } from "./generated/client.js";

export function mainAgentId(sessionId: string): string {
  return `${sessionId}-main`;
}

export function getImportSession(
  tx: Prisma.TransactionClient,
  sessionId: string
) {
  return tx.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      name: true,
      status: true,
      endedAt: true,
      metadata: true,
      dataRevision: true,
      model: true,
      createdAt: true,
      definitionWriteHashes: true,
    },
  });
}

export class MainAgentIdCollisionError extends Error {
  constructor(mainId: string, sessionId: string, ownerSessionId: string) {
    super(
      `main-agent id "${mainId}" for session "${sessionId}" collides with a row owned by "${ownerSessionId}" (or a non-main row); refusing to reparent`
    );
    this.name = "MainAgentIdCollisionError";
  }
}

export type ImportedMainAgentSpine = {
  mainId: string;
  sessionId: string;
  status: string;
  awaitingSince: string | null;
  startedAt: string | null;
  now: string;
  endedAt: string | null;
};

export async function upsertImportedMainAgentSpine(
  tx: Prisma.TransactionClient,
  spine: ImportedMainAgentSpine
): Promise<void> {
  const { mainId, sessionId, status, awaitingSince, startedAt, now, endedAt } =
    spine;
  const collidingRows = await tx.$queryRawUnsafe<
    Array<{ session_id: string; type: string }>
  >("SELECT session_id, type FROM agents WHERE id = $1", mainId);
  const existing = collidingRows[0];
  if (
    existing &&
    (existing.session_id !== sessionId || existing.type !== "main")
  ) {
    throw new MainAgentIdCollisionError(mainId, sessionId, existing.session_id);
  }
  if (existing) {
    await tx.$executeRawUnsafe(
      `UPDATE agents SET
         name = 'main',
         type = 'main',
         subagent_type = NULL,
         status = $1,
         task = NULL,
         current_tool = NULL,
         awaiting_input_since = $2,
         started_at = COALESCE(started_at, $3),
         updated_at = $4,
         ended_at = $5,
         parent_agent_id = NULL,
         metadata = NULL
       WHERE id = $6`,
      status,
      awaitingSince,
      startedAt,
      now,
      endedAt,
      mainId
    );
    return;
  }
  await tx.$executeRawUnsafe(
    `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, current_tool, awaiting_input_since, started_at, updated_at, ended_at, parent_agent_id, metadata)
     VALUES ($1, $2, 'main', 'main', NULL, $3, NULL, NULL, $4, $5, $6, $7, NULL, NULL)`,
    mainId,
    sessionId,
    status,
    awaitingSince,
    startedAt,
    now,
    endedAt
  );
}
