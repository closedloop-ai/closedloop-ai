import type { ArtifactType } from "@repo/api/src/types/artifact";
import { ThreadSource } from "@repo/api/src/types/comment";
import { Prisma, type TransactionClient } from "@repo/database";

export const directCommentCountService = {
  async read(
    db: Pick<TransactionClient, "$queryRaw">,
    organizationId: string,
    artifactIds: readonly string[],
    artifactType?: ArtifactType
  ): Promise<Map<string, number>> {
    if (!artifactIds.length) {
      return new Map();
    }
    const rows = await db.$queryRaw<
      { artifactId: string; commentCount: number }[]
    >(Prisma.sql`
      SELECT a.id AS "artifactId", COUNT(DISTINCT c.thread_id)::int AS "commentCount"
      FROM artifacts a
      LEFT JOIN comment_threads t ON ${directCommentThreadScopeSql()}
      LEFT JOIN comments c ON c.thread_id = t.id AND c.deleted_at IS NULL
      WHERE a.organization_id = ${organizationId}::uuid AND a.id = ANY(${artifactIds}::uuid[])
        ${artifactType ? Prisma.sql`AND a.type = ${artifactType}::"ArtifactType"` : Prisma.empty}
      GROUP BY a.id
    `);
    return new Map(rows.map((row) => [row.artifactId, row.commentCount]));
  },
};

/** The same live-thread count for a sort key on an artifact aliased as `a`. */
export function directCommentThreadCountSql(): Prisma.Sql {
  return Prisma.sql`(
    SELECT COUNT(*)::int
    FROM comment_threads t
    WHERE ${directCommentThreadScopeSql()}
      AND EXISTS (
        SELECT 1 FROM comments c WHERE c.thread_id = t.id AND c.deleted_at IS NULL
      )
  )`;
}

function directCommentThreadScopeSql(): Prisma.Sql {
  return Prisma.sql`t.artifact_id = a.id AND t.organization_id = a.organization_id
    AND t.source IN (${ThreadSource.Native}::"ThreadSource", ${ThreadSource.Liveblocks}::"ThreadSource")`;
}
