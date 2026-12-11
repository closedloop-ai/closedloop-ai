import type { PullRequest } from "@octokit/webhooks-types";
import { mapPullRequestAuthor } from "@repo/github/pull-request-author";
import { buildPullRequestDetailUpdate } from "@/app/branches/github-projection-writer";
import { pullRequestState } from "./pull-request-lifecycle-decision";

export function pullRequestToDetailUpdate(pullRequest: PullRequest) {
  return {
    ...buildPullRequestDetailUpdate(
      {
        number: pullRequest.number,
        title: pullRequest.title,
        htmlUrl: pullRequest.html_url,
        baseBranch: pullRequest.base.ref,
        prState: pullRequestState(pullRequest),
        isDraft: pullRequest.draft ?? false,
        additions: pullRequest.additions,
        deletions: pullRequest.deletions,
        changedFiles: pullRequest.changed_files,
        githubCreatedAt: pullRequest.created_at
          ? new Date(pullRequest.created_at)
          : null,
        githubUpdatedAt: pullRequest.updated_at
          ? new Date(pullRequest.updated_at)
          : null,
        closedAt: pullRequest.closed_at
          ? new Date(pullRequest.closed_at)
          : null,
        mergedAt: pullRequest.merged_at
          ? new Date(pullRequest.merged_at)
          : null,
        mergeCommitSha: pullRequest.merge_commit_sha ?? null,
        ...mapPullRequestAuthor(pullRequest.user),
      },
      { setCurrent: false }
    ),
    body: pullRequest.body ?? null,
  };
}
