import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { parseGitHubPullRequestUrl } from "@repo/github/pull-request-url";

export function extractTrackedPullRequestNumbers(
  repositoryFullName: string,
  trackedPrUrls: readonly string[]
): number[] {
  const canonicalName = normalizeRepoFullName(repositoryFullName);
  const seen = new Set<number>();
  const numbers: number[] = [];
  for (const url of trackedPrUrls) {
    const parsed = parseGitHubPullRequestUrl(url);
    if (
      !parsed ||
      normalizeRepoFullName(parsed.fullName) !== canonicalName ||
      seen.has(parsed.number)
    ) {
      continue;
    }
    seen.add(parsed.number);
    numbers.push(parsed.number);
  }
  return numbers;
}
