import {
  Prisma,
  type SessionDetail,
  type TransactionClient,
} from "@repo/database";
import { resolveByAnyIndexKey } from "@/lib/index-key-lookup";
import type { IngestAgentComponentInvocationPartInput } from "./component-invocations";

export async function resolveInvocationSession(
  tx: TransactionClient,
  input: IngestAgentComponentInvocationPartInput
) {
  const local = await resolveByAnyIndexKey(
    input.part.externalSessionId,
    (candidate) =>
      tx.sessionDetail.findFirst({
        where: {
          computeTargetId: input.computeTargetId,
          externalSessionId: candidate,
          artifact: { organizationId: input.organizationId },
        },
        select: { artifactId: true, computeTargetId: true },
      })
  );
  const started = await resolveByAnyIndexKey(
    input.part.externalSessionId,
    (candidate) => resolveStartedGenerationSession(tx, input, candidate)
  );
  if (started) {
    return started.record;
  }
  if (local) {
    return local.record;
  }
  const historical = await resolveByAnyIndexKey(
    input.part.externalSessionId,
    (candidate) => resolveHistoricalInvocationSession(tx, input, candidate)
  );
  return historical?.record ?? null;
}

async function resolveStartedGenerationSession(
  tx: TransactionClient,
  input: IngestAgentComponentInvocationPartInput,
  candidate: string
): Promise<Pick<SessionDetail, "artifactId" | "computeTargetId"> | null> {
  const { part } = input;
  const rows = await tx.$queryRaw<
    Pick<SessionDetail, "artifactId" | "computeTargetId">[]
  >(
    Prisma.sql`
    SELECT session.artifact_id::text AS "artifactId",
           session.compute_target_id::text AS "computeTargetId"
      FROM agent_component_invocation_generations AS gen
      JOIN session_detail AS session ON session.artifact_id = gen.agent_session_id
      JOIN artifacts AS artifact ON artifact.id = session.artifact_id
      JOIN compute_targets AS owner ON owner.id = session.compute_target_id
      JOIN compute_targets AS sender ON sender.id = ${input.computeTargetId}::uuid
     WHERE session.external_session_id = ${candidate}
       AND artifact.organization_id = ${input.organizationId}::uuid
       AND owner.user_id = sender.user_id
       AND gen.external_generation_id = ${part.externalGenerationId}
       AND gen.source_updated_at = ${new Date(part.sourceUpdatedAt)}
       AND gen.data_revision = ${part.dataRevision}
       AND gen.source_sequence = ${part.sourceSequence}
     ORDER BY gen.created_at ASC, session.artifact_id ASC
     LIMIT 1
  `
  );
  return rows[0] ?? null;
}

async function resolveHistoricalInvocationSession(
  tx: TransactionClient,
  input: IngestAgentComponentInvocationPartInput,
  candidate: string
): Promise<Pick<SessionDetail, "artifactId" | "computeTargetId"> | null> {
  const rows = await tx.$queryRaw<
    Pick<SessionDetail, "artifactId" | "computeTargetId">[]
  >(
    Prisma.sql`
    SELECT MIN(session.artifact_id::text) AS "artifactId",
           MIN(session.compute_target_id::text) AS "computeTargetId"
      FROM session_detail AS session
      JOIN artifacts AS artifact ON artifact.id = session.artifact_id
      JOIN compute_targets AS owner ON owner.id = session.compute_target_id
      JOIN compute_targets AS sender ON sender.id = ${input.computeTargetId}::uuid
     WHERE session.external_session_id = ${candidate}
       AND artifact.organization_id = ${input.organizationId}::uuid
       AND owner.user_id = sender.user_id
    HAVING COUNT(*) = 1
  `
  );
  return rows[0] ?? null;
}
