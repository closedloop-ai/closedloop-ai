import { describe, expect, it } from "vitest";
import { extractTrackedPullRequestNumbers } from "./tracked-pull-requests";

describe("extractTrackedPullRequestNumbers", () => {
  it("matches tracked PR urls whose casing differs from the repository name", () => {
    expect(
      extractTrackedPullRequestNumbers("acme/repo", [
        "https://github.com/Acme/Repo/pull/42",
      ])
    ).toEqual([42]);
  });

  it("keeps this repository's PR numbers once each, in first-seen order", () => {
    expect(
      extractTrackedPullRequestNumbers("acme/repo", [
        "https://github.com/acme/repo/pull/42",
        "https://github.com/other/repo/pull/7",
        "https://github.com/acme/repo/pull/9",
        "https://github.com/acme/repo/pull/42",
        "not a pull request url",
      ])
    ).toEqual([42, 9]);
  });
});
