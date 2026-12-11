import { LinkType } from "@repo/api/src/types/artifact";
import type { TransactionClient } from "@repo/database";
import type { CanonicalParentLinkRow } from "./canonical-parents";

/** Hydrating a parent label must never walk that parent's off-page children. */
export function readProjectTreeIncomingLinks(
  db: Pick<TransactionClient, "artifactLink">,
  organizationId: string,
  targetIds: string[],
  excludedSourceIds?: string[]
): Promise<CanonicalParentLinkRow[]> {
  if (targetIds.length === 0) {
    return Promise.resolve([]);
  }

  return db.artifactLink.findMany({
    where: {
      organizationId,
      linkType: LinkType.Produces,
      targetId: { in: targetIds },
      ...(excludedSourceIds && { sourceId: { notIn: excludedSourceIds } }),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: CANONICAL_PARENT_LINK_SELECT,
  });
}

const CANONICAL_PARENT_LINK_SELECT = {
  id: true,
  sourceId: true,
  targetId: true,
  linkType: true,
  sortOrder: true,
  metadata: true,
  createdAt: true,
} as const satisfies Record<keyof CanonicalParentLinkRow, true>;
