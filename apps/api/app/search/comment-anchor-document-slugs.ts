import { ArtifactType } from "@repo/api/src/types/artifact";
import type { SearchHit } from "@repo/api/src/types/search";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { withDb } from "@repo/database";

export async function withCommentAnchorDocumentSlugs(
  organizationId: string,
  hits: SearchHit[]
): Promise<SearchHit[]> {
  const anchorIds = [
    ...new Set(
      hits.flatMap((hit) => {
        const anchorId = documentAnchorId(hit);
        return anchorId === null ? [] : [anchorId];
      })
    ),
  ];
  if (anchorIds.length === 0) {
    return hits;
  }
  const documents = await withDb((db) =>
    db.artifact.findMany({
      where: {
        id: { in: anchorIds },
        organizationId,
        type: ArtifactType.Document,
      },
      select: { id: true, slug: true },
    })
  );
  const slugById = new Map(
    documents.flatMap(({ id, slug }) => (slug ? [[id, slug] as const] : []))
  );
  return hits.map((hit) => {
    const anchorId = documentAnchorId(hit);
    const slug = anchorId === null ? undefined : slugById.get(anchorId);
    return slug === undefined ? hit : { ...hit, slug };
  });
}

function documentAnchorId(hit: SearchHit): string | null {
  return hit.entityType === SearchEntityType.Comment &&
    hit.entitySubtype === ArtifactType.Document &&
    hit.anchorEntityId !== undefined
    ? hit.anchorEntityId
    : null;
}
