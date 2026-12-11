import { SESSION_MESH_WAKES_PER_AGENT } from "@repo/api/src/types/session-mesh";
import { Prisma, withDb } from "@repo/database";

export async function readPendingWakes(input: {
  organizationId: string;
  userId: string;
  agentIds: string[];
}): Promise<{ agentId: string; messageIds: string[] }[]> {
  if (input.agentIds.length === 0) {
    return [];
  }
  const rows = await withDb((db) =>
    db.$queryRaw<{ agentId: string; messageId: string }[]>(Prisma.sql`
        SELECT ranked.recipient_agent_id AS "agentId",
               ranked.message_id::text AS "messageId"
        FROM (
          SELECT delivery.id,
                 delivery.recipient_agent_id,
                 delivery.message_id,
                 ROW_NUMBER() OVER (
                   PARTITION BY delivery.recipient_agent_id
                   ORDER BY delivery.id
                 ) AS rank
          FROM session_mesh_deliveries delivery
          JOIN session_mesh_messages message
            ON message.id = delivery.message_id
          WHERE delivery.organization_id = ${input.organizationId}::uuid
            AND delivery.recipient_user_id = ${input.userId}::uuid
            AND delivery.recipient_agent_id IN (${Prisma.join(input.agentIds)})
            AND delivery.status = 'queued'
            AND delivery.relevance -> 'wake' = 'true'::jsonb
            AND message.expires_at > ${new Date()}
        ) ranked
        WHERE ranked.rank <= ${SESSION_MESH_WAKES_PER_AGENT}
        ORDER BY ranked.id
      `)
  );
  const byAgent = new Map<string, string[]>();
  for (const row of rows) {
    const ids = byAgent.get(row.agentId) ?? [];
    ids.push(row.messageId);
    byAgent.set(row.agentId, ids);
  }
  return [...byAgent].map(([agentId, messageIds]) => ({ agentId, messageIds }));
}
