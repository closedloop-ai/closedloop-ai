import { Prisma, withDb } from "@repo/database";
import { crossSessionSourceKey } from "@repo/lib/attribution/allocation-inputs";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { storedIsAVersionOfIncomingSql } from "../token-event-source-identity";

export async function readIdentitySharingSiblingIds(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<string[]> {
  const siblings = new Set<string>();
  const identities = new Set<string>();
  for (const row of await readCopiesAndIdentities(session)) {
    if (row.sessionId !== null) {
      siblings.add(row.sessionId);
    }
    if (crossSessionSourceKey(row.sourceIdentity) !== null) {
      identities.add(JSON.stringify([row.sourceIdentity, row.eventCreatedAt]));
    }
  }
  for (const row of await readInIdChunks([...identities], (chunk) =>
    readForkSiblingIds(session, chunk)
  )) {
    siblings.add(row.sessionId);
  }
  return [...siblings];
}

function readCopiesAndIdentities(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<
  {
    sessionId: string | null;
    sourceIdentity: unknown;
    eventCreatedAt: Date | null;
  }[]
> {
  return withDb(
    (db) => db.$queryRaw<
      {
        sessionId: string | null;
        sourceIdentity: unknown;
        eventCreatedAt: Date | null;
      }[]
    >`
      SELECT other.artifact_id AS "sessionId",
             NULL::jsonb AS "sourceIdentity",
             NULL::timestamp(3) AS "eventCreatedAt"
      FROM session_detail AS own
      JOIN artifacts AS own_artifact ON own_artifact.id = own.artifact_id
      JOIN session_detail AS other
        ON other.harness = own.harness
       AND other.external_session_id = own.external_session_id
       AND other.artifact_id <> own.artifact_id
      JOIN artifacts AS other_artifact ON other_artifact.id = other.artifact_id
      WHERE own.artifact_id = ${session.agentSessionId}::uuid
        AND own_artifact.organization_id = ${session.organizationId}::uuid
        AND other_artifact.organization_id = ${session.organizationId}::uuid
        -- A NULL owner matches nothing, so a session with no owner has no copy.
        AND other_artifact.created_by_id = own_artifact.created_by_id
      UNION ALL
      SELECT NULL::uuid, identities.source_identity, identities.event_created_at
      FROM (
        SELECT DISTINCT event.source_identity, event.event_created_at
        FROM agent_session_token_events AS event
        JOIN artifacts AS own_artifact
          ON own_artifact.id = event.agent_session_id
        WHERE event.agent_session_id = ${session.agentSessionId}::uuid
          AND own_artifact.organization_id = ${session.organizationId}::uuid
          AND event.source_identity IS NOT NULL
      ) AS identities
    `
  );
}

function readForkSiblingIds(
  session: { organizationId: string; agentSessionId: string },
  identities: readonly string[]
): Promise<{ sessionId: string }[]> {
  return withDb(
    (db) => db.$queryRaw<{ sessionId: string }[]>`
      SELECT DISTINCT other.artifact_id AS "sessionId"
      FROM (
        SELECT pair -> 0 AS source_identity,
               (pair ->> 1)::timestamp(3) AS event_created_at
        FROM jsonb_array_elements(${`[${identities.join(",")}]`}::jsonb) AS pair
      ) AS incoming
      JOIN agent_session_token_events AS other_event
        ON other_event.source_identity = incoming.source_identity
        OR ${storedIsAVersionOfIncomingSql(Prisma.raw("other_event"), Prisma.raw("incoming"))}
      JOIN session_detail AS other
        ON other.artifact_id = other_event.agent_session_id
      JOIN artifacts AS other_artifact ON other_artifact.id = other.artifact_id
      JOIN session_detail AS own
        ON own.artifact_id = ${session.agentSessionId}::uuid
      JOIN artifacts AS own_artifact ON own_artifact.id = own.artifact_id
      WHERE other_event.agent_session_id <> own.artifact_id
        AND other_artifact.organization_id = ${session.organizationId}::uuid
        AND own_artifact.organization_id = ${session.organizationId}::uuid
        AND other_artifact.created_by_id = own_artifact.created_by_id
        AND NOT (
          other.harness = own.harness
          AND other.external_session_id = own.external_session_id
        )
    `
  );
}

export function lowerComputeTargetCopySql(
  organizationId: string,
  aliases: {
    other: Prisma.Sql;
    otherArtifact: Prisma.Sql;
    own: Prisma.Sql;
    ownArtifact: Prisma.Sql;
  }
): Prisma.Sql {
  const { other, otherArtifact, own, ownArtifact } = aliases;
  return Prisma.sql`${otherArtifact}.organization_id = ${organizationId}::uuid
        AND ${ownArtifact}.organization_id = ${organizationId}::uuid
        -- A NULL owner matches nothing, so a session with no owner has no copy.
        AND ${otherArtifact}.created_by_id = ${ownArtifact}.created_by_id
        AND ${other}.harness = ${own}.harness
        AND ${other}.external_session_id = ${own}.external_session_id
        AND ${other}.compute_target_id < ${own}.compute_target_id`;
}

/**
 * ISS-12552's owned-usage rule as a predicate: `event`, held by the
 * `session_detail` row `record` (with its `artifacts` row `recordArtifact`),
 * counts for that record only when no copy on a lower compute target holds the
 * same event. A record with no copy owns all its events.
 */
export function ownedTokenEventSql(
  organizationId: string,
  aliases: {
    record: Prisma.Sql;
    recordArtifact: Prisma.Sql;
    event: Prisma.Sql;
  }
): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
        SELECT 1
        FROM session_detail AS lower_copy
        JOIN artifacts AS lower_artifact
          ON lower_artifact.id = lower_copy.artifact_id
        JOIN agent_session_token_events AS held
          ON held.agent_session_id = lower_copy.artifact_id
         AND held.external_event_id = ${aliases.event}.external_event_id
        WHERE ${lowerComputeTargetCopySql(organizationId, {
          other: Prisma.sql`lower_copy`,
          otherArtifact: Prisma.sql`lower_artifact`,
          own: aliases.record,
          ownArtifact: aliases.recordArtifact,
        })}
      )`;
}
