import { describe, expect, it } from "vitest";
import { IssueStatus } from "./document.ts";
import {
  GitHubNativeIssueStatus,
  statusFromGitHubIssue,
  statusToGitHubIssue,
} from "./github-issue-status.ts";

describe("GitHub issue status mapping", () => {
  it.each([
    [GitHubNativeIssueStatus.Backlog, IssueStatus.Backlog],
    [GitHubNativeIssueStatus.Todo, IssueStatus.Todo],
    [GitHubNativeIssueStatus.InProgress, IssueStatus.InProgress],
    [GitHubNativeIssueStatus.InReview, IssueStatus.InReview],
    [GitHubNativeIssueStatus.Done, IssueStatus.Done],
    [GitHubNativeIssueStatus.NotPlanned, IssueStatus.Canceled],
    [GitHubNativeIssueStatus.Duplicate, IssueStatus.Canceled],
  ])("maps available provider preview value %s to %s", (status, native) => {
    expect(statusFromGitHubIssue({ state: "open", status })).toBe(native);
  });
  it("preserves the native open substate where GitHub statuses are unavailable", () => {
    expect(
      statusFromGitHubIssue(
        { state: "open", status: null },
        IssueStatus.InProgress
      )
    ).toBe(IssueStatus.InProgress);
    expect(
      statusFromGitHubIssue(
        { state: "open", status: "Future value" },
        IssueStatus.InReview
      )
    ).toBe(IssueStatus.InReview);
    expect(statusFromGitHubIssue({ state: "open", status: "toString" })).toBe(
      IssueStatus.Backlog
    );
  });
  it("maps a closed duplicate or not-planned issue to canceled while keeping other closures terminal", () => {
    for (const stateReason of ["duplicate", "not_planned"]) {
      expect(statusFromGitHubIssue({ state: "closed", stateReason })).toBe(
        IssueStatus.Canceled
      );
    }
    expect(
      statusFromGitHubIssue(
        { state: "closed", stateReason: null },
        IssueStatus.InProgress
      )
    ).toBe(IssueStatus.Done);
  });
  it("maps representable native statuses and leaves unrepresentable native substates unspecified", () => {
    expect(statusToGitHubIssue(IssueStatus.InProgress)).toBe(
      GitHubNativeIssueStatus.InProgress
    );
    expect(statusToGitHubIssue(IssueStatus.Blocked)).toBeUndefined();
    expect(statusToGitHubIssue("toString")).toBeUndefined();
  });
});

it("does not turn an unknown closure reason into completed work", () => {
  expect(
    statusFromGitHubIssue(
      { state: "closed", stateReason: "future_reason" },
      IssueStatus.InProgress
    )
  ).toBe(IssueStatus.InProgress);
  expect(
    statusFromGitHubIssue({ state: "closed", stateReason: "future_reason" })
  ).toBe(IssueStatus.Backlog);
});
it("an unrelated title change cannot reset an unrepresentable local substate", () => {
  expect(
    statusFromGitHubIssue(
      { state: "open", status: GitHubNativeIssueStatus.InProgress },
      IssueStatus.Blocked,
      { state: "open", status: GitHubNativeIssueStatus.InProgress }
    )
  ).toBe(IssueStatus.Blocked);
});
it("accepts malformed/new preview metadata without executing its coercion methods", () => {
  expect(
    statusFromGitHubIssue(
      { state: "open", status: { toString: 42 } },
      IssueStatus.InReview
    )
  ).toBe(IssueStatus.InReview);
});
