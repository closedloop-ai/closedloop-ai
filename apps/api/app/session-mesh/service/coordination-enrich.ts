import { Prisma } from "@repo/database";
import { parseJsonObject } from "@/lib/json-schema";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import {
  isExplicitMeshSessionIdentity,
  type MeshSessionIdentitySnapshot,
  meshSessionIdentitySnapshotValidator,
} from "./mesh-session-identity";

export async function enrichPendingMeshRecipient(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    agentId: string;
    deliveryIds: string[];
    observedAt: Date;
  },
  snapshot: MeshSessionIdentitySnapshot
) {
  if (
    !isExplicitMeshSessionIdentity(snapshot) ||
    input.deliveryIds.length === 0
  ) {
    return;
  }
  const rows = await db.sessionMeshCoordinationEvent.findMany({
    where: {
      organizationId: input.organizationId,
      recipientUserId: input.userId,
      recipientAgentId: input.agentId,
      deliveryId: { in: input.deliveryIds },
      resolvedAt: null,
    },
    select: { id: true, recipientIdentity: true },
    take: DELIVERY_BATCH,
  });
  const eligible = rows
    .filter((row) => canEnrich(row, input))
    .map((row) => row.id);
  if (eligible.length === 0) {
    return;
  }
  await db.$executeRaw(Prisma.sql`
    UPDATE session_mesh_coordination_events SET recipient_identity=${JSON.stringify(snapshot)}::jsonb,
      latest_observed_at=GREATEST(latest_observed_at,${input.observedAt}::timestamp),
      next_attempt_at=LEAST(next_attempt_at,${input.observedAt}::timestamp),evidence_invalid=false
    WHERE organization_id=${input.organizationId}::uuid AND recipient_user_id=${input.userId}::uuid
      AND recipient_agent_id=${input.agentId} AND resolved_at IS NULL
      AND id IN (${Prisma.join(eligible.map((id) => Prisma.sql`${id}::uuid`))})
      AND (recipient_identity='null'::jsonb OR recipient_identity->>'version'='1')
      AND NOT COALESCE(
        recipient_identity->'lineageValid'='true'::jsonb
        AND recipient_identity->>'userId'=recipient_user_id::text
        AND recipient_identity->>'agentId'=recipient_agent_id
        AND jsonb_typeof(recipient_identity->'harness')='string'
        AND jsonb_typeof(recipient_identity->'externalSessionId')='string'
        AND length(recipient_identity->>'externalSessionId')>0
        AND COALESCE(recipient_identity#>>'{lineage,sessionId}',recipient_identity#>>'{lineage,threadId}')=recipient_identity->>'externalSessionId',false)
  `);
}

function canEnrich(
  row: { id: string; recipientIdentity: Prisma.JsonValue },
  input: { organizationId: string; userId: string; agentId: string }
) {
  if (row.recipientIdentity === null) {
    return true;
  }
  const object = parseJsonObject(row.recipientIdentity);
  if (object?.version !== 1) {
    return false;
  }
  const parsed = meshSessionIdentitySnapshotValidator.safeParse(object);
  if (
    !(parsed.success && parsed.data.lineageValid) ||
    parsed.data.userId !== input.userId ||
    parsed.data.agentId !== input.agentId
  ) {
    reportSessionMeshImpactEvidenceInvalid({
      organizationId: input.organizationId,
      coordinationEventId: row.id,
    });
    return true;
  }
  return !isExplicitMeshSessionIdentity(parsed.data);
}

export const DELIVERY_BATCH = 200;
