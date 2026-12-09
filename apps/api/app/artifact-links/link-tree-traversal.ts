import type { ArtifactLink } from "@repo/api/src/types/artifact";
import { LinkDirection, type LinkType } from "@repo/api/src/types/artifact";
import { type Prisma, withDb } from "@repo/database";
import { sourceVisibleArtifactLinkWhere } from "@/lib/github/source-access";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { ARTIFACT_LINK_SELECT, toArtifactLink } from "./link-projections";

export type AnnotatedLink = { link: ArtifactLink; fromArtifactId: string };

const FRONTIER_FIXED_BIND_PARAMETERS = 16;

export const FRONTIER_ID_CHUNK_SIZE = Math.floor(
  (POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS - FRONTIER_FIXED_BIND_PARAMETERS) / 2
);

export async function traverseLinkTree(
  organizationId: string,
  artifactIds: string | readonly string[],
  direction: LinkDirection,
  maxDepth: number,
  linkType?: LinkType
): Promise<AnnotatedLink[]> {
  const seeds = traversalSeeds(artifactIds);
  const visited = new Set<string>(seeds);
  const collectedIds = new Set<string>();
  const collected: AnnotatedLink[] = [];
  let frontier: string[] = seeds;

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const linksByNode = await fetchFrontierLinks(
      organizationId,
      frontier,
      direction,
      linkType
    );
    const nextFrontier: string[] = [];

    for (const nodeId of frontier) {
      for (const link of linksByNode.get(nodeId) ?? []) {
        if (collectedIds.has(link.id)) {
          continue;
        }
        collectedIds.add(link.id);
        collected.push({ link, fromArtifactId: nodeId });

        const otherId =
          link.sourceId === nodeId ? link.targetId : link.sourceId;
        if (!visited.has(otherId)) {
          visited.add(otherId);
          nextFrontier.push(otherId);
        }
      }
    }
    frontier = nextFrontier;
  }

  return collected;
}

async function fetchFrontierLinks(
  organizationId: string,
  frontier: readonly string[],
  direction: LinkDirection,
  linkType?: LinkType
): Promise<Map<string, ArtifactLink[]>> {
  const byNode = new Map<string, ArtifactLink[]>();

  for (
    let start = 0;
    start < frontier.length;
    start += FRONTIER_ID_CHUNK_SIZE
  ) {
    const idChunk = frontier.slice(start, start + FRONTIER_ID_CHUNK_SIZE);
    const inChunk = new Set(idChunk);
    const rows = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          ...sourceVisibleArtifactLinkWhere(organizationId),
          ...buildFrontierDirectionFilter(idChunk, direction),
          ...(linkType ? { linkType } : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: ARTIFACT_LINK_SELECT,
      })
    );

    for (const row of rows) {
      const link = toArtifactLink(row);
      for (const nodeId of attachmentNodeIds(link, direction, inChunk)) {
        const bucket = byNode.get(nodeId);
        if (bucket) {
          bucket.push(link);
        } else {
          byNode.set(nodeId, [link]);
        }
      }
    }
  }

  return byNode;
}

function buildFrontierDirectionFilter(
  ids: readonly string[],
  direction: LinkDirection
): Prisma.ArtifactLinkWhereInput {
  const idFilter = { in: [...ids] };
  if (direction === LinkDirection.Source) {
    return { targetId: idFilter };
  }
  if (direction === LinkDirection.Target) {
    return { sourceId: idFilter };
  }
  return { OR: [{ sourceId: idFilter }, { targetId: idFilter }] };
}

function attachmentNodeIds(
  link: ArtifactLink,
  direction: LinkDirection,
  frontier: ReadonlySet<string>
): string[] {
  if (direction === LinkDirection.Source) {
    return frontier.has(link.targetId) ? [link.targetId] : [];
  }
  if (direction === LinkDirection.Target) {
    return frontier.has(link.sourceId) ? [link.sourceId] : [];
  }
  const ids: string[] = [];
  if (frontier.has(link.sourceId)) {
    ids.push(link.sourceId);
  }
  if (frontier.has(link.targetId) && link.targetId !== link.sourceId) {
    ids.push(link.targetId);
  }
  return ids;
}

function traversalSeeds(artifactIds: string | readonly string[]): string[] {
  return typeof artifactIds === "string"
    ? [artifactIds]
    : [...new Set(artifactIds)];
}
