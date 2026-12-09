import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import { z } from "zod";
import { parseGitHubPullRequestUrl } from "./pull-request-url";

const recordSchema = z.record(z.string(), z.json());
const branchSchema = z.object({
  name: z.string().min(1),
  repository: z.object({ nameWithOwner: z.string().min(1) }),
});
export function issueRelationNativeTargets(
  lane: GitHubIssueRelationLane,
  values: unknown[]
) {
  const nodes = z.array(recordSchema).parse(values);
  const pullRequestUrls = new Set<string>();
  const branches: Array<{ repositoryFullName: string; branchName: string }> =
    [];
  const commits: Array<{
    repositoryFullName: string;
    sha: string;
    url: string;
  }> = [];
  for (const row of nodes) {
    if (lane === GitHubIssueRelationLane.LinkedBranches) {
      if (row.ref === null) {
        continue;
      }
      const ref = branchSchema.parse(row.ref);
      branches.push({
        repositoryFullName: normalizeRepoFullName(ref.repository.nameWithOwner),
        branchName: ref.name,
      });
      continue;
    }
    const candidates =
      lane === GitHubIssueRelationLane.ClosingPullRequests
        ? [row]
        : [row.source, row.closer, row.subject, row.commit];
    for (const value of candidates) {
      const candidate = readRelationSource(value);
      if (!candidate) {
        continue;
      }
      const { source, sourceUrl } = candidate;
      const pr = parseGitHubPullRequestUrl(sourceUrl);
      if (pr) {
        pullRequestUrls.add(
          `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`
        );
        continue;
      }
      if (typeof source.oid === "string") {
        commits.push(readCommitTarget(sourceUrl, source.oid));
      }
    }
  }
  return { pullRequestUrls: [...pullRequestUrls], branches, commits };
}

function readRelationSource(value: unknown) {
  const candidate = recordSchema.safeParse(value);
  if (!candidate.success) {
    return null;
  }
  const source = candidate.data;
  if (typeof source.url !== "string") {
    return null;
  }
  return { source, sourceUrl: source.url };
}

function readCommitTarget(sourceUrl: string, sha: string) {
  const url = new URL(sourceUrl);
  const parts = url.pathname.split("/");
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    parts[3] !== "commit" ||
    parts[4] !== sha
  ) {
    throw new Error("Invalid source commit identity");
  }
  return {
    repositoryFullName: normalizeRepoFullName(`${parts[1]}/${parts[2]}`),
    sha,
    url: sourceUrl,
  };
}
