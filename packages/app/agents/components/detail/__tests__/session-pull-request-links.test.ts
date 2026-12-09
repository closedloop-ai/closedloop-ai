import {
  type SessionPR,
  SessionPrLifecycleStatus,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  getPullRequestHref,
  pullRequestSubject,
  toTitleCase,
} from "../session-pull-request-links";

const REPO = "closedloop-ai/closedloop-ai";

function pr(overrides: Partial<SessionPR> = {}): SessionPR {
  return {
    num: 4170,
    status: SessionPrLifecycleStatus.Merged,
    title: "Enable the merge queue",
    ...overrides,
  };
}

describe("Session pull-request link identity (ISS-4793, PLN-2175)", () => {
  it("builds the GitHub URL from the repo and a positive PR number", () => {
    expect(getPullRequestHref(pr(), REPO)).toBe(
      "https://github.com/closedloop-ai/closedloop-ai/pull/4170"
    );
  });

  it("keeps an unresolved repository without a destination", () => {
    expect(getPullRequestHref(pr(), null)).toBeNull();
  });

  it.each([0, -3, "abc", ""])("rejects the non-PR-number %p", (num) => {
    expect(getPullRequestHref(pr({ num }), REPO)).toBeNull();
  });

  it("omits a missing subject and the projection's placeholder", () => {
    expect(pullRequestSubject(pr({ title: "" }))).toBe("");
    expect(pullRequestSubject(pr({ title: "PR #4170" }))).toBe("");
  });

  it("keeps a real subject that mentions the PR number", () => {
    expect(pullRequestSubject(pr({ title: "Revert PR #4170" }))).toBe(
      "Revert PR #4170"
    );
  });

  it("keeps the canonical multi-word status capitalization", () => {
    expect(toTitleCase("changes requested")).toBe("Changes Requested");
  });
});
