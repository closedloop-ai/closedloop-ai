import {
  resolveSessionRepositoryDisplay,
  resolveSessionRepositoryFullName,
  resolveSessionRepositoryLabel,
  SESSION_REPOSITORY_UNKNOWN_LABEL,
  SessionRepositoryDisplayKind,
  toGitHubRepoPath,
} from "@repo/app/agents/lib/session-repository-label";
import { describe, expect, it } from "vitest";

describe("session repository identity (FEA-3780)", () => {
  it("resolves a well-formed remote", () => {
    expect(
      resolveSessionRepositoryFullName({
        repositoryFullName: "closedloop-ai/closedloop-ai",
      })
    ).toBe("closedloop-ai/closedloop-ai");
    expect(
      resolveSessionRepositoryLabel({
        repositoryFullName: "closedloop-ai/closedloop-ai",
      })
    ).toBe("closedloop-ai/closedloop-ai");
  });

  it("trims surrounding whitespace off an otherwise valid remote", () => {
    expect(
      resolveSessionRepositoryLabel({
        repositoryFullName: "  closedloop-ai/closedloop-ai  ",
      })
    ).toBe("closedloop-ai/closedloop-ai");
  });

  it("preserves the stored spelling verbatim", () => {
    expect(
      resolveSessionRepositoryLabel({ repositoryFullName: "Owner/Repo.js" })
    ).toBe("Owner/Repo.js");
  });

  it("falls back to the `repo` alias when `repositoryFullName` is absent", () => {
    expect(
      resolveSessionRepositoryLabel({
        repositoryFullName: null,
        repo: "closedloop-ai/closedloop-ai",
      })
    ).toBe("closedloop-ai/closedloop-ai");
  });

  it("skips a degenerate `repositoryFullName` in favour of a valid alias", () => {
    expect(
      resolveSessionRepositoryLabel({
        repositoryFullName: "/",
        repo: "closedloop-ai/closedloop-ai",
      })
    ).toBe("closedloop-ai/closedloop-ai");
  });

  it("never renders a bare slash — the reported FEA-3780 symptom", () => {
    expect(resolveSessionRepositoryFullName({ repositoryFullName: "/" })).toBe(
      null
    );
    expect(resolveSessionRepositoryLabel({ repositoryFullName: "/" })).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
    expect(resolveSessionRepositoryLabel({ repo: "/" })).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["filesystem root", "/"],
    ["repeated slashes", "//"],
    ["slashes and whitespace", "  / "],
  ])("rejects %s — it carries no identity", (_label, value) => {
    expect(resolveSessionRepositoryLabel({ repositoryFullName: value })).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
  });

  it.each([
    ["a local-path remote", "my projects/repo"],
    ["a gitolite remote", "~user/repo"],
    ["a non-ASCII self-hosted owner", "Grüne/repo"],
    ["a deeper self-hosted path", "group/subgroup/repo"],
    ["a single-segment name", "closedloop-ai"],
  ])("renders %s rather than claiming Unknown", (_label, value) => {
    expect(resolveSessionRepositoryLabel({ repositoryFullName: value })).toBe(
      value
    );
  });

  it("reports Unknown when the record carries no repository fields at all", () => {
    expect(resolveSessionRepositoryFullName({})).toBe(null);
    expect(resolveSessionRepositoryLabel({})).toBe(
      SESSION_REPOSITORY_UNKNOWN_LABEL
    );
    expect(
      resolveSessionRepositoryLabel({ repositoryFullName: null, repo: null })
    ).toBe(SESSION_REPOSITORY_UNKNOWN_LABEL);
  });
});

describe("toGitHubRepoPath", () => {
  it("accepts a github-shaped owner/repo", () => {
    expect(toGitHubRepoPath("closedloop-ai/closedloop-ai")).toBe(
      "closedloop-ai/closedloop-ai"
    );
    expect(toGitHubRepoPath("  Owner/Repo.js  ")).toBe("Owner/Repo.js");
  });

  it.each([
    ["empty", ""],
    ["filesystem root", "/"],
    ["a local-path remote", "my projects/repo"],
    ["a gitolite remote", "~user/repo"],
    ["a non-ASCII owner", "Grüne/repo"],
    ["a three-segment path", "group/subgroup/repo"],
    ["a single segment", "closedloop-ai"],
  ])("rejects %s — it cannot become a github.com URL", (_label, value) => {
    expect(toGitHubRepoPath(value)).toBe(null);
  });
});

describe("resolveSessionRepositoryDisplay (ISS-4996)", () => {
  it("resolves a real remote", () => {
    expect(
      resolveSessionRepositoryDisplay({
        repositoryFullName: "closedloop-ai/closedloop-ai",
      })
    ).toEqual({
      kind: SessionRepositoryDisplayKind.Resolved,
      label: "closedloop-ai/closedloop-ai",
    });
  });

  it("classifies SES-78746's both-null record as Absent, not Malformed", () => {
    expect(
      resolveSessionRepositoryDisplay({
        repositoryFullName: null,
        repo: null,
      }).kind
    ).toBe(SessionRepositoryDisplayKind.Absent);
  });

  it("classifies an omitted field as Absent — omission is not corruption", () => {
    expect(resolveSessionRepositoryDisplay({}).kind).toBe(
      SessionRepositoryDisplayKind.Absent
    );
  });

  it("classifies a stored value carrying no identity as Malformed", () => {
    for (const stored of ["", "   ", "/", "//"]) {
      expect(
        resolveSessionRepositoryDisplay({ repositoryFullName: stored }).kind
      ).toBe(SessionRepositoryDisplayKind.Malformed);
    }
  });

  it("gives null and an empty string DIFFERENT classifications", () => {
    expect(
      resolveSessionRepositoryDisplay({ repositoryFullName: null }).kind
    ).not.toBe(
      resolveSessionRepositoryDisplay({ repositoryFullName: "" }).kind
    );
  });

  it("still resolves when the malformed field has a good compatibility alias", () => {
    expect(
      resolveSessionRepositoryDisplay({
        repositoryFullName: "",
        repo: "owner/repo",
      })
    ).toEqual({
      kind: SessionRepositoryDisplayKind.Resolved,
      label: "owner/repo",
    });
  });
});
