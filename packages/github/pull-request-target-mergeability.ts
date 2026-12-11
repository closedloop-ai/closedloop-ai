export const GitHubTargetMergeability = {
  Clean: "MERGEABLE",
  Conflicting: "CONFLICTING",
  Unknown: "UNKNOWN",
} as const;
export type GitHubTargetMergeability =
  (typeof GitHubTargetMergeability)[keyof typeof GitHubTargetMergeability];

export function normalizeGitHubTargetMergeability(
  value: unknown
): GitHubTargetMergeability {
  if (value === true || value === GitHubTargetMergeability.Clean) {
    return GitHubTargetMergeability.Clean;
  }
  if (value === false || value === GitHubTargetMergeability.Conflicting) {
    return GitHubTargetMergeability.Conflicting;
  }
  return GitHubTargetMergeability.Unknown;
}
