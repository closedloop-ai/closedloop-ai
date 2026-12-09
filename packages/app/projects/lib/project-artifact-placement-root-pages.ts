import { applyPlacementToProjectTree } from "@repo/api/src/types/project-artifact-placement-tree";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import type { InfiniteData } from "@tanstack/react-query";

type PlacementIntent = Parameters<typeof applyPlacementToProjectTree>[1];

export type ProjectTreeRootPages = InfiniteData<
  ProjectTreeDetailsResponse,
  unknown
>;

export function isProjectTreeRootPages(
  value: unknown
): value is ProjectTreeRootPages {
  return (
    typeof value === "object" &&
    value !== null &&
    "pages" in value &&
    Array.isArray(value.pages) &&
    value.pages.length > 0 &&
    value.pages.every(
      (page: unknown) =>
        typeof page === "object" &&
        page !== null &&
        "nodes" in page &&
        Array.isArray(page.nodes)
    )
  );
}

export function applyPlacementToRootPages(
  data: ProjectTreeRootPages,
  intent: PlacementIntent,
  currentProjectId: string
): ProjectTreeRootPages {
  const [first] = data.pages;
  if (!first) {
    return data;
  }
  const merged = {
    ...first,
    nodes: data.pages.flatMap((page) => page.nodes),
  };
  const moved = applyPlacementToProjectTree(merged, intent, currentProjectId);
  if (moved === merged) {
    return data;
  }
  let offset = 0;
  const pages = data.pages.map((page, index) => {
    const isLast = index === data.pages.length - 1;
    const count = isLast ? moved.nodes.length - offset : page.nodes.length;
    const nodes = moved.nodes.slice(offset, offset + count);
    offset += count;
    return { ...page, nodes };
  });
  return { ...data, pages };
}
