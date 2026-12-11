import { describe, expect, it } from "vitest";
import { normalizeRepositoryIdentity } from "./repository-identity.ts";

describe("normalizeRepositoryIdentity (ISS-4996)", () => {
  it("preserves the stored spelling verbatim, trimming only", () => {
    expect(normalizeRepositoryIdentity("Owner/Repo.js")).toBe("Owner/Repo.js");
    expect(normalizeRepositoryIdentity("  closedloop-ai/closedloop-ai  ")).toBe(
      "closedloop-ai/closedloop-ai"
    );
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["filesystem root", "/"],
    ["repeated slashes", "//"],
    ["slashes and whitespace", "  / "],
  ])("rejects %s — it carries no identity", (_label, value) => {
    expect(normalizeRepositoryIdentity(value)).toBe(null);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ])("returns null for %s", (_label, value) => {
    expect(normalizeRepositoryIdentity(value)).toBe(null);
  });

  it.each([
    ["a local-path remote", "my projects/repo"],
    ["a gitolite remote", "~user/repo"],
    ["a non-ASCII self-hosted owner", "Grüne/repo"],
    ["a deeper self-hosted path", "group/subgroup/repo"],
    ["a single-segment name", "closedloop-ai"],
  ])("accepts %s rather than rejecting it as malformed", (_label, value) => {
    expect(normalizeRepositoryIdentity(value)).toBe(value);
  });
});
