import type { Octokit } from "@octokit/rest";
import { GitHubNativeIssueStatus } from "@repo/api/src/types/github-issue-status";
import { describe, expect, it, vi } from "vitest";
import {
  readRepositoryIssuePage,
  repositoryIssueUpdateObserved,
} from "../issues";
import { GitHubProviderResultStatus } from "../provider-result";

describe("repository issue source pagination", () => {
  it("continues through a full PR-only source page", async () => {
    const listForRepo = vi.fn().mockResolvedValue({
      data: Array.from({ length: 100 }, () => ({
        pull_request: { url: "pr" },
      })),
    });
    const octokit = { issues: { listForRepo } } as unknown as Octokit;
    const result = await readRepositoryIssuePage(
      octokit,
      { owner: "acme", repo: "app" },
      1
    );
    expect(result).toEqual({
      status: GitHubProviderResultStatus.Success,
      value: { issues: [], nextPage: 2 },
    });
    expect(listForRepo).toHaveBeenCalledWith(
      expect.objectContaining({ state: "all", page: 1 })
    );
  });

  it("retains closed issues and finishes only at a short source page", async () => {
    const issue = { number: 2, state: "closed" };
    const octokit = {
      issues: { listForRepo: vi.fn().mockResolvedValue({ data: [issue] }) },
    } as unknown as Octokit;
    const result = await readRepositoryIssuePage(
      octokit,
      { owner: "acme", repo: "app" },
      2
    );
    expect(result).toEqual({
      status: GitHubProviderResultStatus.Success,
      value: { issues: [issue], nextPage: undefined },
    });
  });

  it("preserves provider failure instead of reporting a successful empty import", async () => {
    const octokit = {
      issues: { listForRepo: vi.fn().mockRejectedValue({ status: 429 }) },
    } as unknown as Octokit;
    const result = await readRepositoryIssuePage(
      octokit,
      { owner: "acme", repo: "app" },
      1
    );
    expect(result.status).not.toBe(GitHubProviderResultStatus.Success);
  });
});

describe("repository issue write observation", () => {
  const source = {
    title: "Issue",
    body: "Body",
    state: "closed",
    state_reason: "completed",
    status: null,
    labels: [{ name: "Bug" }],
    assignees: [{ login: "Human" }],
  };
  it("does not accept ignored issue writes as synchronized", () => {
    expect(repositoryIssueUpdateObserved(source, { title: "Changed" })).toBe(
      false
    );
    expect(
      repositoryIssueUpdateObserved(source, {
        state: "open",
        stateReason: "reopened",
      })
    ).toBe(false);
    expect(repositoryIssueUpdateObserved(source, { labels: [] })).toBe(false);
    expect(repositoryIssueUpdateObserved(source, { assignees: [] })).toBe(
      false
    );
  });
  it("compares exact values and order-independent provider identities", () => {
    expect(
      repositoryIssueUpdateObserved(source, {
        title: "Issue",
        body: "Body",
        state: "closed",
        stateReason: "completed",
        labels: ["bug"],
        assignees: ["human"],
      })
    ).toBe(true);
  });
  it("requires a requested native preview status to be observed", () => {
    expect(
      repositoryIssueUpdateObserved(source, {
        nativeStatus: GitHubNativeIssueStatus.Done,
      })
    ).toBe(false);
  });
});

describe("incremental source recovery pages", () => {
  it("uses the durable observation watermark while preserving GitHub's closed-issue pagination", async () => {
    const listForRepo = vi.fn().mockResolvedValue({ data: [] });
    const octokit = { issues: { listForRepo } } as unknown as Octokit;
    const since = "2026-12-04T00:00:00.000Z";
    await readRepositoryIssuePage(
      octokit,
      { owner: "acme", repo: "app" },
      2,
      since
    );
    expect(listForRepo).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "all",
        sort: "updated",
        direction: "asc",
        page: 2,
        since,
      })
    );
  });
});
