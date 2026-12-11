import { type Prisma, withDb } from "@repo/database";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

export type TagRelationRow = Prisma.TagArtifactGetPayload<{
  include: { tag: true };
}>;

const TAG_RELATION_FIXED_BIND_PARAMETERS = 16;

export const TAG_RELATION_ID_CHUNK_SIZE =
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS - TAG_RELATION_FIXED_BIND_PARAMETERS;

export async function fetchTagRelationsByArtifact(
  artifactIds: string[],
  organizationId?: string
): Promise<Map<string, TagRelationRow[]>> {
  const byArtifact = new Map<string, TagRelationRow[]>();

  for (
    let start = 0;
    start < artifactIds.length;
    start += TAG_RELATION_ID_CHUNK_SIZE
  ) {
    const idChunk = artifactIds.slice(
      start,
      start + TAG_RELATION_ID_CHUNK_SIZE
    );
    const relations = await withDb((db) =>
      db.tagArtifact.findMany({
        where: {
          artifactId: { in: idChunk },
          ...(organizationId === undefined ? {} : { tag: { organizationId } }),
        },
        include: { tag: true },
      })
    );
    for (const relation of relations) {
      const existing = byArtifact.get(relation.artifactId);
      if (existing) {
        existing.push(relation);
        continue;
      }
      byArtifact.set(relation.artifactId, [relation]);
    }
  }

  return byArtifact;
}
