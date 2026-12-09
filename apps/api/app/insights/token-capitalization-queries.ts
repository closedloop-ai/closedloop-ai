import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";

export type UsageGroupRow = {
  sessionId: string;
  sessionName: string | null;
  actorId: string | null;
  projectId: string | null;
  repositoryFullName: string | null;
  harness: string | null;
  model: string;
  phase: string | null;
  day: string;
  priced: boolean;
  firstEventAt: Date;
  lastEventAt: Date;
  eventCount: bigint;
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  estimatedCost: Prisma.Decimal | null;
};

export function fetchUsageGroups(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<UsageGroupRow[]> {
  return withDb((db) =>
    db.$queryRaw<UsageGroupRow[]>(Prisma.sql`
      WITH scoped_sessions AS MATERIALIZED (
        SELECT
          s.artifact_id,
          a.name,
          a.created_by_id,
          a.project_id,
          s.repository_full_name,
          s.harness
        FROM session_detail s
        JOIN artifacts a ON a.id = s.artifact_id
        WHERE (${scopeSql})
          AND s.last_activity_at >= ${start}
      )
      SELECT
        sc.artifact_id::text AS "sessionId",
        sc.name AS "sessionName",
        sc.created_by_id::text AS "actorId",
        sc.project_id::text AS "projectId",
        sc.repository_full_name AS "repositoryFullName",
        sc.harness AS "harness",
        g.model AS "model",
        g.phase AS "phase",
        to_char(g.day, 'YYYY-MM-DD') AS "day",
        g.priced AS "priced",
        g.first_at AS "firstEventAt",
        g.last_at AS "lastEventAt",
        g.n AS "eventCount",
        g.input_tokens AS "inputTokens",
        g.output_tokens AS "outputTokens",
        g.cache_read_tokens AS "cacheReadTokens",
        g.cache_write_tokens AS "cacheWriteTokens",
        g.cost AS "estimatedCost"
      FROM scoped_sessions sc
      CROSS JOIN LATERAL (
        SELECT
          e.model,
          ph.phase,
          date_trunc('day', e.event_created_at) AS day,
          (e.estimated_cost IS NOT NULL) AS priced,
          MIN(e.event_created_at) AS first_at,
          MAX(e.event_created_at) AS last_at,
          COUNT(*)::bigint AS n,
          SUM(e.input_tokens)::bigint AS input_tokens,
          SUM(e.output_tokens)::bigint AS output_tokens,
          SUM(e.cache_read_tokens)::bigint AS cache_read_tokens,
          SUM(e.cache_write_tokens)::bigint AS cache_write_tokens,
          SUM(e.estimated_cost) AS cost
        FROM agent_session_token_events e
        LEFT JOIN LATERAL (
          SELECT
            CASE
              WHEN latest.end_ms > (EXTRACT(EPOCH FROM e.event_created_at) * 1000)::bigint
              THEN latest.phase
            END AS phase
          FROM (
            SELECT seg.phase, seg.end_ms
            FROM agent_session_activity_segments seg
            WHERE seg.agent_session_id = e.agent_session_id
              AND seg.start_ms <= (EXTRACT(EPOCH FROM e.event_created_at) * 1000)::bigint
            ORDER BY seg.start_ms DESC
            LIMIT 1
          ) latest
        ) ph ON true
        WHERE e.agent_session_id = sc.artifact_id
          AND e.event_created_at >= ${start}
          AND e.event_created_at < ${end}
        GROUP BY e.model, ph.phase, date_trunc('day', e.event_created_at), (e.estimated_cost IS NOT NULL)
      ) g
      ORDER BY g.first_at, sc.artifact_id, g.model, g.phase NULLS LAST, g.priced
    `)
  );
}

export type ProjectRow = {
  id: string;
  name: string;
  teamNames: string[];
};

export function fetchProjects(
  organizationId: string,
  projectIds: readonly string[],
  limiter?: LimitFunction
): Promise<ProjectRow[]> {
  return readInIdChunks(
    projectIds,
    async (chunk) => {
      const rows = await withDb((db) =>
        db.project.findMany({
          where: { organizationId, id: { in: chunk } },
          select: {
            id: true,
            name: true,
            teams: { select: { team: { select: { name: true } } } },
          },
        })
      );
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        teamNames: row.teams.map((projectTeam) => projectTeam.team.name),
      }));
    },
    limiter
  );
}

export type ActorRow = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
};

export function fetchActors(
  organizationId: string,
  userIds: readonly string[],
  limiter?: LimitFunction
): Promise<ActorRow[]> {
  return readInIdChunks(
    userIds,
    (chunk) =>
      withDb((db) =>
        db.user.findMany({
          where: { organizationId, id: { in: chunk } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      ),
    limiter
  );
}

export type ShareRow = {
  sessionId: string;
  artifactId: string;
  provenTokens: bigint;
  estimatedTokens: bigint;
  lastAllocatedAt: Date;
};

export function fetchSessionShares(
  organizationId: string,
  sessionIds: readonly string[],
  start: Date,
  end: Date,
  limiter?: LimitFunction
): Promise<ShareRow[]> {
  return readInIdChunks(
    sessionIds,
    (chunk) =>
      withDb((db) =>
        db.$queryRaw<ShareRow[]>(Prisma.sql`
        SELECT
          sh.session_artifact_id::text AS "sessionId",
          sh.recipient_artifact_id::text AS "artifactId",
          SUM(sh.proven_tokens)::bigint AS "provenTokens",
          SUM(sh.estimated_tokens)::bigint AS "estimatedTokens",
          MAX(sh.as_of) AS "lastAllocatedAt"
        FROM agent_session_allocation_shares sh
        JOIN agent_session_allocations a
          ON a.organization_id = sh.organization_id
         AND a.session_artifact_id = sh.session_artifact_id
        WHERE sh.organization_id = ${organizationId}::uuid
          AND sh.session_artifact_id = ANY(${chunk}::uuid[])
          AND sh.bucket_start >= ${start}
          AND sh.bucket_start < ${end}
        GROUP BY sh.session_artifact_id, sh.recipient_artifact_id
      `)
      ),
    limiter
  );
}

export type ArtifactRow = {
  id: string;
  type: string;
  subtype: string | null;
  slug: string | null;
  name: string;
};

export function fetchArtifacts(
  organizationId: string,
  artifactIds: readonly string[],
  limiter?: LimitFunction
): Promise<ArtifactRow[]> {
  return readInIdChunks(
    artifactIds,
    (chunk) =>
      withDb((db) =>
        db.artifact.findMany({
          where: { organizationId, id: { in: chunk } },
          select: {
            id: true,
            type: true,
            subtype: true,
            slug: true,
            name: true,
          },
        })
      ),
    limiter
  );
}
