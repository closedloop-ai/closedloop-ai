import { LinkType } from "@repo/api/src/types/artifact";
import { Prisma, type SessionMeshCoordinationEvent } from "@repo/database";
import { z } from "zod";
import { parseJsonObject } from "@/lib/json-schema";
import {
  MESH_COORDINATION_METADATA_KEY,
  MESH_COORDINATION_ORIGIN,
  MeshCoordinationResolution,
} from "./coordination-evidence";
import {
  findMeshSessionArtifact,
  meshSessionIdentitySnapshotValidator,
} from "./mesh-session-identity";

const ownedMetadataValidator = z.object({
  origin: z.literal(MESH_COORDINATION_ORIGIN),
  version: z.literal(1),
  firstObservedAt: z.string().datetime(),
  lastObservedAt: z.string().datetime(),
});

export async function projectMeshCoordinationEvent(
  db: Prisma.TransactionClient,
  event: SessionMeshCoordinationEvent,
  now: Date
) {
  const author = readIdentity(
    event.authorIdentity,
    event.authorUserId,
    event.authorAgentId
  );
  const recipient = readIdentity(
    event.recipientIdentity,
    event.recipientUserId,
    event.recipientAgentId
  );
  if (
    !(
      author?.harness &&
      author.externalSessionId &&
      recipient?.harness &&
      recipient.externalSessionId
    )
  ) {
    return null;
  }
  const [source, target] = await Promise.all([
    findMeshSessionArtifact(
      db,
      event.organizationId,
      author.userId,
      author.harness,
      author.externalSessionId
    ),
    findMeshSessionArtifact(
      db,
      event.organizationId,
      recipient.userId,
      recipient.harness,
      recipient.externalSessionId
    ),
  ]);
  if (!(source && target)) {
    return null;
  }
  let artifactLinkId: string | null = null;
  let resolution: string = MeshCoordinationResolution.SameSession;
  if (source.artifactId !== target.artifactId) {
    resolution = MeshCoordinationResolution.Linked;
    const metadata = {
      [MESH_COORDINATION_METADATA_KEY]: {
        origin: MESH_COORDINATION_ORIGIN,
        version: 1,
        firstObservedAt: event.observedAt.toISOString(),
        lastObservedAt: event.latestObservedAt.toISOString(),
        latestMessageId: event.messageId,
        latestEvidenceKind: event.evidenceKind,
        latestAuthorAgentId: event.authorAgentId,
        latestRecipientAgentId: event.recipientAgentId,
      },
    };
    const link = await db.artifactLink.upsert({
      where: {
        sourceId_targetId_linkType: {
          sourceId: source.artifactId,
          targetId: target.artifactId,
          linkType: LinkType.RelatesTo,
        },
      },
      create: {
        organizationId: event.organizationId,
        sourceId: source.artifactId,
        targetId: target.artifactId,
        linkType: LinkType.RelatesTo,
        metadata,
      },
      update: {},
      select: { id: true, organizationId: true, metadata: true },
    });
    if (link.organizationId !== event.organizationId) {
      throw new MeshCoordinationEvidenceError();
    }
    await restateOwnedMetadata(db, event, link);
    artifactLinkId = link.id;
  }
  await db.sessionMeshCoordinationEvent.updateMany({
    where: {
      id: event.id,
      organizationId: event.organizationId,
      resolvedAt: null,
    },
    data: {
      sourceArtifactId: source.artifactId,
      targetArtifactId: target.artifactId,
      artifactLinkId,
      resolution,
      resolvedAt: now,
      evidenceInvalid: false,
    },
  });
  return resolution;
}

function readIdentity(value: unknown, userId: string, agentId: string) {
  const object = parseJsonObject(value);
  if (object?.version !== 1) {
    return null;
  }
  const parsed = meshSessionIdentitySnapshotValidator.safeParse(object);
  if (
    !(parsed.success && parsed.data.lineageValid) ||
    parsed.data.userId !== userId ||
    parsed.data.agentId !== agentId
  ) {
    throw new MeshCoordinationEvidenceError();
  }
  return parsed.data;
}

async function restateOwnedMetadata(
  db: Prisma.TransactionClient,
  event: SessionMeshCoordinationEvent,
  link: { id: string; metadata: Prisma.JsonValue }
) {
  const object = parseJsonObject(link.metadata);
  const owned = parseJsonObject(object?.[MESH_COORDINATION_METADATA_KEY]);
  if (owned?.origin !== MESH_COORDINATION_ORIGIN || owned.version !== 1) {
    return;
  }
  if (!ownedMetadataValidator.safeParse(owned).success) {
    throw new MeshCoordinationEvidenceError();
  }
  await db.$executeRaw(Prisma.sql`
    UPDATE artifact_links SET metadata=jsonb_set(metadata,'{sessionMeshCoordination}',
      (metadata->'sessionMeshCoordination') || jsonb_build_object(
        'firstObservedAt',CASE WHEN (metadata#>>'{sessionMeshCoordination,firstObservedAt}')::timestamptz <= ${event.observedAt}::timestamptz
          THEN metadata#>>'{sessionMeshCoordination,firstObservedAt}' ELSE ${event.observedAt.toISOString()} END,
        'lastObservedAt',CASE WHEN (metadata#>>'{sessionMeshCoordination,lastObservedAt}')::timestamptz >= ${event.latestObservedAt}::timestamptz
          THEN metadata#>>'{sessionMeshCoordination,lastObservedAt}' ELSE ${event.latestObservedAt.toISOString()} END
      ) || CASE WHEN (metadata#>>'{sessionMeshCoordination,lastObservedAt}')::timestamptz <= ${event.latestObservedAt}::timestamptz
        THEN jsonb_build_object('latestMessageId',${event.messageId},'latestEvidenceKind',${event.evidenceKind},
          'latestAuthorAgentId',${event.authorAgentId},'latestRecipientAgentId',${event.recipientAgentId})
        ELSE '{}'::jsonb END,true)
    WHERE id=${link.id}::uuid AND organization_id=${event.organizationId}::uuid
      AND metadata#>>'{sessionMeshCoordination,origin}'=${MESH_COORDINATION_ORIGIN}
      AND metadata#>>'{sessionMeshCoordination,version}'='1'
  `);
}

export class MeshCoordinationEvidenceError extends Error {
  constructor() {
    super("Invalid persisted Session Mesh coordination evidence");
    this.name = "MeshCoordinationEvidenceError";
  }
}
