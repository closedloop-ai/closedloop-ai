import type { QueryFilters, QueryKey } from "@tanstack/react-query";

export type ArtifactCacheRoot =
  | QueryKey
  | ((artifactId: string) => QueryFilters);

export function resolveArtifactCacheRoot(
  root: ArtifactCacheRoot,
  artifactId: string
): QueryFilters {
  if (typeof root === "function") {
    return root(artifactId);
  }
  return { queryKey: root };
}
