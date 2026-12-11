import { describe, expect, it } from "vitest";
import {
  BranchAssociatedPullRequestProvenance,
  selectBranchAssociatedPullRequests,
} from "./branch-associated-pull-request.ts";
import {
  gitHubIssuePullRequestCandidatesSchema,
  gitHubIssuePullRequestQueuedSchema,
} from "./github-issue-pull-request.ts";
import { GitHubPRState } from "./github-status.ts";

describe("GitHub issue PR candidates boundary", () => {
  it("preserves real repository-qualified identities and their native UUID mapping", () => {
    const source = fixture();
    expect(gitHubIssuePullRequestCandidatesSchema.parse(source)).toEqual(
      source
    );
  });
  it("rejects a missing native identity instead of publishing a GitHub id as a native id", () => {
    expect(
      gitHubIssuePullRequestCandidatesSchema.safeParse({
        ...fixture(),
        nativeIds: {},
      }).success
    ).toBe(false);
  });
  it("rejects incomplete pagination without its continuation", () => {
    expect(
      gitHubIssuePullRequestCandidatesSchema.safeParse({
        ...fixture(),
        hasMore: true,
      }).success
    ).toBe(false);
  });
  it("only treats an explicit true as queued", () => {
    for (const value of [false, null, {}, "true"]) {
      expect(gitHubIssuePullRequestQueuedSchema.safeParse(value).success).toBe(
        false
      );
    }
    expect(gitHubIssuePullRequestQueuedSchema.parse(true)).toBe(true);
  });
});
function fixture() {
  const { collection } = selectBranchAssociatedPullRequests(
    [
      {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        number: 8919,
        title: "Fixture",
        url: "https://github.com/closedloop-ai/closedloop-ai/pull/8919",
        state: GitHubPRState.Open,
        isDraft: false,
        reviewDecision: null,
        openedAt: "2026-10-01T00:00:00.000Z",
        closedAt: null,
        mergedAt: null,
        observedAt: "2026-10-01T00:00:00.000Z",
      },
    ],
    BranchAssociatedPullRequestProvenance.PersistedCloud
  );
  return {
    collection,
    nativeIds: {
      [collection.items[0].id]: "019c24dc-9445-75ec-8136-c4e6d83147fa",
    },
    hasMore: false,
  };
}
