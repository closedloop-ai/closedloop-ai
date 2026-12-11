import { GitHubPRState } from "@repo/api/src/types/github";
import { describe, expect, it } from "vitest";
import {
  getPullRequestLifecycle,
  PullRequestLifecycle,
  PullRequestLifecycleLabels,
} from "../pull-request-lifecycle";

describe("getPullRequestLifecycle", () => {
  it.each([
    {
      expected: PullRequestLifecycle.Open,
      name: "OPEN/isDraft=false",
      pullRequest: { isDraft: false, prState: GitHubPRState.Open },
    },
    {
      expected: PullRequestLifecycle.Draft,
      name: "OPEN/isDraft=true",
      pullRequest: { isDraft: true, prState: GitHubPRState.Open },
    },
    {
      expected: PullRequestLifecycle.Closed,
      name: "CLOSED/isDraft=false",
      pullRequest: { isDraft: false, prState: GitHubPRState.Closed },
    },
    {
      expected: PullRequestLifecycle.Closed,
      name: "CLOSED/isDraft=true",
      pullRequest: { isDraft: true, prState: GitHubPRState.Closed },
    },
    {
      expected: PullRequestLifecycle.Merged,
      name: "MERGED/isDraft=false",
      pullRequest: { isDraft: false, prState: GitHubPRState.Merged },
    },
    {
      expected: PullRequestLifecycle.Merged,
      name: "MERGED/isDraft=true",
      pullRequest: { isDraft: true, prState: GitHubPRState.Merged },
    },
    {
      expected: PullRequestLifecycle.Closed,
      name: "state field wins over stale draft/open prState",
      pullRequest: {
        isDraft: true,
        prState: GitHubPRState.Open,
        state: GitHubPRState.Closed,
      },
    },
    {
      expected: null,
      name: "missing PR state",
      pullRequest: { isDraft: true, prState: null },
    },
    {
      expected: null,
      name: "null PR detail",
      pullRequest: null,
    },
  ] as const)("derives $name as $expected", ({ expected, pullRequest }) => {
    expect(getPullRequestLifecycle(pullRequest)).toBe(expected);
  });

  it("keeps the Draft label canonical", () => {
    expect(PullRequestLifecycleLabels[PullRequestLifecycle.Draft]).toBe(
      "Draft"
    );
  });
});
