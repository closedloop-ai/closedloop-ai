import { resolveArtifactDateWindow } from "@repo/api/src/types/artifact-date-filter";
import type { FindDocumentsOptions } from "@repo/api/src/types/document";
import type { AssignedTreeFacets } from "@repo/app/projects/hooks/use-assigned-artifact-tree";

export type DocumentListFacetParams = Pick<
  FindDocumentsOptions,
  | "status"
  | "priority"
  | "tagIds"
  | "favoritesOnly"
  | "hideCompletedItems"
  | "dateWindow"
>;

export const ADAPTED_FACET_KEYS: Record<keyof AssignedTreeFacets, true> = {
  dateField: true,
  dateFrom: true,
  dateTo: true,
  favoritesOnly: true,
  hideCompletedItems: true,
  priority: true,
  status: true,
  tagId: true,
};

export function toDocumentListFacets(
  facets: AssignedTreeFacets
): DocumentListFacetParams {
  const dateWindow = resolveArtifactDateWindow(facets);
  return {
    ...(facets.status ? { status: facets.status } : {}),
    ...(facets.priority ? { priority: facets.priority } : {}),
    ...(facets.tagId ? { tagIds: facets.tagId } : {}),
    ...(facets.favoritesOnly ? { favoritesOnly: true } : {}),
    ...(facets.hideCompletedItems ? { hideCompletedItems: true } : {}),
    ...(dateWindow ? { dateWindow } : {}),
  };
}
