export type ArtifactListEmptyNoun = "documents" | "issues" | "artifacts";

export const ArtifactListEmptyStateKind = {
  FirstUseEmpty: "first-use-empty",
  NoResults: "no-results",
  BlockingError: "blocking-error",
  StaleNoResults: "stale-no-results",
} as const;
export type ArtifactListEmptyStateKind =
  (typeof ArtifactListEmptyStateKind)[keyof typeof ArtifactListEmptyStateKind];

export function noResultsTitle(noun: ArtifactListEmptyNoun) {
  return `No matching ${noun}`;
}

export function noResultsDescription(noun: ArtifactListEmptyNoun) {
  return `No ${noun} match the current filters. Try clearing or widening a filter.`;
}

export function staleNoResultsDescription(noun: ArtifactListEmptyNoun) {
  return `These are the ${noun} that loaded before the refresh failed, and none of them match the current filters.`;
}
