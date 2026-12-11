import { GitHubDiffSide } from "@repo/database";

export function normalizeGitHubDiffSide(
  side: string | null | undefined
): GitHubDiffSide | null {
  if (side === "LEFT") {
    return GitHubDiffSide.LEFT;
  }
  if (side === "RIGHT") {
    return GitHubDiffSide.RIGHT;
  }
  return null;
}
