import { Result, Status } from "@repo/api/src/types/result";
import { sessionMeshLineageValidator } from "@repo/api/src/types/session-mesh";
import {
  SessionMeshAvoidanceAction,
  type SessionMeshAvoidanceInput,
} from "@repo/api/src/types/session-mesh-avoidance";
import { Prisma, withDb } from "@repo/database";
import { findMeshSessionArtifact } from "./mesh-session-identity";

export const sessionMeshAvoidanceService = {
  record(
    organizationId: string,
    userId: string,
    input: SessionMeshAvoidanceInput
  ): Promise<Result<{ id: string }>> {
    return withDb.tx(async (db) => {
      const actor = await db.sessionMeshPresence.findFirst({
        where: {
          organizationId,
          userId,
          agentId: input.agentId,
          expiresAt: { gt: new Date() },
        },
      });
      if (!actor) {
        return Result.err(Status.Forbidden);
      }
      if (input.action === SessionMeshAvoidanceAction.Stop) {
        return recordStop(db, organizationId, userId, actor.repository, input);
      }
      return recordCompletion(db, organizationId, userId, actor, input);
    });
  },
};

async function recordStop(
  db: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  repository: string,
  input: Extract<
    SessionMeshAvoidanceInput,
    { action: typeof SessionMeshAvoidanceAction.Stop }
  >
): Promise<Result<{ id: string }>> {
  const delivery = await db.sessionMeshDelivery.findFirst({
    where: {
      organizationId,
      messageId: input.messageId,
      recipientUserId: userId,
      recipientAgentId: input.agentId,
      deliveredAt: { not: null },
    },
    include: { message: true },
  });
  const completing = await db.sessionMeshPresence.findFirst({
    where: {
      organizationId,
      agentId: input.completingAgentId,
      repository,
    },
  });
  if (!(delivery && completing) || input.agentId === input.completingAgentId) {
    return Result.err(Status.Forbidden);
  }
  const incident = await db.sessionMeshAvoidanceIncident.upsert({
    where: {
      organizationId_workScope_stoppedAgentId_completingAgentId: {
        organizationId,
        workScope: input.workScope,
        stoppedAgentId: input.agentId,
        completingAgentId: input.completingAgentId,
      },
    },
    create: {
      organizationId,
      userId,
      workScope: input.workScope,
      stoppedAgentId: input.agentId,
      completingAgentId: input.completingAgentId,
      interventionMessageId: input.messageId,
      stoppedAt: new Date(),
      evidence: {
        stop: input.evidence,
        repository,
        deliveredAt: delivery.deliveredAt?.toISOString(),
      },
    },
    update: {},
  });
  return Result.ok({ id: incident.id });
}

async function recordCompletion(
  db: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  actor: { harness: string; lineage: unknown },
  input: Extract<
    SessionMeshAvoidanceInput,
    { action: typeof SessionMeshAvoidanceAction.Complete }
  >
): Promise<Result<{ id: string }>> {
  await db.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId + input.incidentId},0))`
  );
  const incident = await db.sessionMeshAvoidanceIncident.findFirst({
    where: {
      id: input.incidentId,
      organizationId,
      completingAgentId: input.agentId,
    },
  });
  const outcome = await db.sessionMeshMessage.findFirst({
    where: {
      id: input.outcomeMessageId,
      organizationId,
      authorUserId: userId,
      authorAgentId: input.agentId,
    },
  });
  const lineage = sessionMeshLineageValidator.parse(actor.lineage);
  const externalSessionId =
    lineage.sessionId ??
    lineage.threadId ??
    input.agentId.slice(actor.harness.length + 1);
  const session = await findMeshSessionArtifact(
    db,
    organizationId,
    userId,
    actor.harness,
    externalSessionId,
    input.completingSessionId
  );
  if (!(incident && outcome) || outcome.createdAt <= incident.stoppedAt) {
    return Result.err(Status.Forbidden);
  }
  if (input.completingSessionId && !session) {
    return Result.err(Status.Forbidden);
  }
  if (incident.deliveredAt) {
    if (
      incident.outcomeMessageId !== input.outcomeMessageId ||
      (incident.completingSessionId !== null &&
        incident.completingSessionId !== session?.artifactId)
    ) {
      return Result.err(Status.Conflict);
    }
    return Result.ok({ id: incident.id });
  }
  await db.sessionMeshAvoidanceIncident.updateMany({
    where: { id: incident.id, organizationId, deliveredAt: null },
    data: {
      outcomeMessageId: outcome.id,
      deliveredAt: outcome.createdAt,
      completingSessionId: session?.artifactId ?? null,
      completingExternalSessionId: externalSessionId,
      completingHarness: actor.harness,
      completingUserId: userId,
      usageDirty: true,
      evidence: {
        stop: incident.evidence,
        completion: input.evidence,
        ...(input.estimatedConflictsPrevented === undefined
          ? {}
          : {
              estimatedConflictsPrevented: input.estimatedConflictsPrevented,
            }),
      },
    },
  });
  return Result.ok({ id: incident.id });
}
