import { describe, expect, it } from "vitest";
import { readGitHubIssueSourceIdentity } from "../issue-source-identity";

describe("current GitHub issue source identity", () => {
  it("takes the actual redirect destination repository and number", () => {
    expect(
      readGitHubIssueSourceIdentity({
        html_url: "https://github.com/ClosedLoop-AI/New-Repo/issues/94",
        repository_url: "https://api.github.com/repos/closedloop-ai/new-repo",
        number: 94,
      })
    ).toEqual({
      host: "github.com",
      owner: "closedloop-ai",
      repo: "new-repo",
      number: 94,
    });
  });
  it("accepts older issue observations without repository_url", () => {
    expect(
      readGitHubIssueSourceIdentity({
        html_url: "https://github.com/closedloop-ai/closedloop-ai/issues/94",
        number: 94,
      })
    ).toMatchObject({ repo: "closedloop-ai", number: 94 });
  });
  it.each([
    { html_url: "https://github.com/org/repo/issues/95", number: 94 },
    { html_url: "https://github.com/org/repo/pull/94", number: 94 },
    { html_url: "https://github.com/org/repo/issues/94/extra", number: 94 },
    { html_url: "https://github.com.evil.test/org/repo/issues/94", number: 94 },
    { html_url: "https://token@github.com/org/repo/issues/94", number: 94 },
    { html_url: "http://github.com/org/repo/issues/94", number: 94 },
    {
      html_url: "https://github.com/org/repo/issues/94",
      repository_url: "https://api.github.com/repos/org/other",
      number: 94,
    },
    {
      html_url: "https://github.com/org/repo/issues/94",
      repository_url: "https://evil.test/repos/org/repo",
      number: 94,
    },
    {
      html_url: "https://github.com/org/repo/issues/94",
      repository_url: "https://api.github.com/repos/org/repo/extra",
      number: 94,
    },
    {
      html_url: "https://github.com/org/repo/issues/94",
      repository_url: 0,
      number: 94,
    },
  ])("rejects inconsistent or untrusted source identity %j", (input) => {
    expect(readGitHubIssueSourceIdentity(input)).toBeNull();
  });
});
