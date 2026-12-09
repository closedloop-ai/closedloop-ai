import { describe, expect, it } from "vitest";
import {
  isSafeRepositorySegment,
  parseGitHubPullRequestUrl,
} from "../pull-request-url";

describe("parseGitHubPullRequestUrl", () => {
  it.each([
    [
      "canonical PR URL",
      "https://github.com/acme/my-repo/pull/42",
      { owner: "acme", repo: "my-repo", number: 42, fullName: "acme/my-repo" },
    ],
    [
      "PR with trailing slash is accepted",
      "https://github.com/acme/my-repo/pull/1/",
      { owner: "acme", repo: "my-repo", number: 1, fullName: "acme/my-repo" },
    ],
    [
      "owner/repo with dots and hyphens",
      "https://github.com/my-org/repo.name/pull/99",
      {
        owner: "my-org",
        repo: "repo.name",
        number: 99,
        fullName: "my-org/repo.name",
      },
    ],
    [
      "PR number 1 (smallest valid)",
      "https://github.com/org/repo/pull/1",
      { owner: "org", repo: "repo", number: 1, fullName: "org/repo" },
    ],
  ])("parses valid %s", (_label, input, expected) => {
    expect(parseGitHubPullRequestUrl(input)).toEqual(expected);
  });

  it.each([
    ["http (non-https)", "http://github.com/acme/repo/pull/1"],
    ["non-github host", "https://gitlab.com/acme/repo/pull/1"],
    [
      "embedded userinfo (SSRF)",
      "https://user:pass@github.com/acme/repo/pull/1",
    ],
    ["embedded username only", "https://user@github.com/acme/repo/pull/1"],
    ["PR number zero", "https://github.com/acme/repo/pull/0"],
    ["missing /pull/ segment", "https://github.com/acme/repo/issues/1"],
    ["too many path segments", "https://github.com/acme/repo/pull/1/files"],
    ["missing repo segment", "https://github.com/acme/pull/1"],
    ["percent-encoded owner", "https://github.com/ac%2Fme/repo/pull/1"],
    ["empty string", ""],
    ["not a URL", "not-a-url"],
    ["javascript: scheme", "javascript:alert(1)"],
    ["data: URI", "data:text/html,<h1>xss</h1>"],
    ["ftp scheme", "ftp://github.com/acme/repo/pull/1"],
  ])("returns null for %s", (_label, input) => {
    expect(parseGitHubPullRequestUrl(input)).toBeNull();
  });
});

describe("isSafeRepositorySegment", () => {
  it.each([
    ["simple name", "acme"],
    ["name with hyphen", "my-org"],
    ["name with underscore", "my_repo"],
    ["name with dot", "repo.js"],
    ["name with digits", "org123"],
    ["mixed alphanumeric", "Abc-Def_123.ghi"],
  ])("accepts %s", (_label, input) => {
    expect(isSafeRepositorySegment(input)).toBe(true);
  });

  it.each([
    ["percent-encoded slash", "ac%2Fme"],
    ["percent-encoded dot", "re%2Eme"],
    ["percent-encoded at-sign", "re%40me"],
    ["forward slash", "ac/me"],
    ["control character NUL", "abc\x00def"],
    ["control character DEL (0x7F)", "abc\x7fdef"],
    ["control character 0x01", "abc\x01def"],
    ["empty string", ""],
    ["invalid percent sequence", "%GG"],
    ["space", "my org"],
    ["at-sign", "@org"],
  ])("rejects %s", (_label, input) => {
    expect(isSafeRepositorySegment(input)).toBe(false);
  });
});
