import { Prisma, withDb } from "@repo/database";
import { z } from "zod";

const rowSchema = z.object({
  day: z.string(),
  queued: z.number().int().nonnegative(),
  detected: z.number().int().nonnegative(),
  surfaced: z.number().int().nonnegative(),
  pathCollisions: z.number().int().nonnegative(),
  symbolCollisions: z.number().int().nonnegative(),
  branchCollisions: z.number().int().nonnegative(),
  pullRequestCollisions: z.number().int().nonnegative(),
  artifactCollisions: z.number().int().nonnegative(),
  blockingCollisions: z.number().int().nonnegative(),
  activeAgents: z.number().int().nonnegative(),
});
export const sessionMeshCollisionDensityValidator = z.array(
  rowSchema.extend({
    pairs: z.number().int().nonnegative(),
    density: z.number().nonnegative().nullable(),
  })
);
export type SessionMeshCollisionDensity = z.infer<
  typeof sessionMeshCollisionDensityValidator
>;

export const SESSION_MESH_COLLISION_PREDICATE = Prisma.sql`(
  (jsonb_typeof(relevance->'pathOverlap') = 'array'
     AND jsonb_array_length(relevance->'pathOverlap') > 0)
  OR (jsonb_typeof(relevance->'symbolOverlap') = 'array'
     AND jsonb_array_length(relevance->'symbolOverlap') > 0)
)`;

function overlapArray(key: string): Prisma.Sql {
  return Prisma.sql`(jsonb_typeof(relevance->${key}) = 'array' AND jsonb_array_length(relevance->${key}) > 0)`;
}

function lineageFlag(key: string): Prisma.Sql {
  return Prisma.sql`(relevance->${key} = 'true'::jsonb)`;
}

export async function readCollisionDensity(
  organizationId: string,
  from: Date,
  to: Date,
  userId?: string
): Promise<SessionMeshCollisionDensity> {
  const rows = await withDb((db) =>
    db.$queryRaw(Prisma.sql`
      SELECT to_char(queued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS queued,
             COUNT(*) FILTER (WHERE ${SESSION_MESH_COLLISION_PREDICATE})::int AS detected,
             COUNT(*) FILTER (
               WHERE ${SESSION_MESH_COLLISION_PREDICATE} AND delivered_at IS NOT NULL
             )::int AS surfaced,
             COUNT(*) FILTER (WHERE ${overlapArray("pathOverlap")})::int AS "pathCollisions",
             COUNT(*) FILTER (WHERE ${overlapArray("symbolOverlap")})::int AS "symbolCollisions",
             COUNT(*) FILTER (WHERE ${lineageFlag("sameBranch")})::int AS "branchCollisions",
             COUNT(*) FILTER (WHERE ${lineageFlag("samePullRequest")})::int AS "pullRequestCollisions",
             COUNT(*) FILTER (WHERE ${overlapArray("artifactOverlap")})::int AS "artifactCollisions",
             COUNT(*) FILTER (
               WHERE ${overlapArray("blocksArtifacts")} OR ${overlapArray("blockedByArtifacts")}
             )::int AS "blockingCollisions",
             COUNT(DISTINCT recipient_agent_id)::int AS "activeAgents"
      FROM session_mesh_deliveries
      WHERE organization_id = ${organizationId}::uuid
        AND queued_at BETWEEN ${from} AND ${to}
        ${userId ? Prisma.sql`AND recipient_user_id = ${userId}::uuid` : Prisma.empty}
      GROUP BY day
      ORDER BY day
    `)
  );
  return z.array(rowSchema).parse(rows).map(withDensity);
}

function withDensity(
  row: z.infer<typeof rowSchema>
): SessionMeshCollisionDensity[number] {
  const pairs = (row.activeAgents * (row.activeAgents - 1)) / 2;
  const measurable = pairs > 0;
  return {
    ...row,
    pairs,
    density: measurable ? row.detected / pairs : null,
  };
}
