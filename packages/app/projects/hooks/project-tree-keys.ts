import type { ProjectTreeQueryFilters } from "@repo/api/src/types/project-tree";

export const projectTreeKeys = {
  all: ["project-tree"] as const,
  detail: (projectId: string, filters?: ProjectTreeQueryFilters) =>
    hasProjectTreeFilters(filters)
      ? ([...projectTreeKeys.all, projectId, "filters", filters] as const)
      : ([...projectTreeKeys.all, projectId] as const),
  withDetails: (projectId: string, filters?: ProjectTreeQueryFilters) =>
    [...projectTreeKeys.detail(projectId, filters), "with-details"] as const,
};

function hasProjectTreeFilters(filters?: ProjectTreeQueryFilters): boolean {
  return (
    Boolean(filters?.contributorUserId) ||
    filters?.limit !== undefined ||
    filters?.category !== undefined ||
    filters?.hierarchy !== undefined ||
    filters?.parentArtifactId !== undefined ||
    filters?.childCursor !== undefined ||
    filters?.childLimit !== undefined ||
    filters?.rootCursor !== undefined ||
    filters?.rootOrder !== undefined ||
    filters?.includeHierarchyRevision === true
  );
}
