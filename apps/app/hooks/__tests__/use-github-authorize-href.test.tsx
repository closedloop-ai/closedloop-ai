import { describe, expect, it } from "vitest";
import { useGitHubAuthorizeHref } from "../use-github-authorize-href";

describe("useGitHubAuthorizeHref", () => {
  it("targets the Clerk linking page", () => {
    expect(useGitHubAuthorizeHref({ returnTo: "/acme/branches" })).toBe(
      "/connect/github/link?returnTo=%2Facme%2Fbranches"
    );
  });

  it("returns the bare linking page without a returnTo", () => {
    expect(useGitHubAuthorizeHref()).toBe("/connect/github/link");
  });
});
