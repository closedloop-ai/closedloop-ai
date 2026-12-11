import { describe, expect, it } from "vitest";
import { normalizeSelectedPullRequestInput } from "../selected-pull-request-identity";

describe("normalizeSelectedPullRequestInput", () => {
  it("re-derives the reported identity from the normalized full name", () => {
    expect(normalizeSelectedPullRequestInput("Acme", "Widgets", 7)).toEqual({
      owner: "acme",
      repo: "widgets",
      pullNumber: 7,
      repositoryFullName: "acme/widgets",
    });
  });

  it("trims surrounding whitespace on both segments", () => {
    expect(
      normalizeSelectedPullRequestInput("  acme  ", " widgets ", 1)
    ).toEqual({
      owner: "acme",
      repo: "widgets",
      pullNumber: 1,
      repositoryFullName: "acme/widgets",
    });
  });

  it("refuses an owner carrying a slash instead of folding it away", () => {
    expect(normalizeSelectedPullRequestInput("/acme", "widgets", 7)).toBeNull();
    expect(
      normalizeSelectedPullRequestInput("evil/acme", "widgets", 7)
    ).toBeNull();
  });

  it("refuses a repo carrying a slash", () => {
    expect(
      normalizeSelectedPullRequestInput("acme", "widgets/private", 7)
    ).toBeNull();
  });

  it("refuses the two slash placements normalization would otherwise absorb", () => {
    expect(normalizeSelectedPullRequestInput("/acme", "widgets", 7)).toBeNull();
    expect(normalizeSelectedPullRequestInput("acme", "widgets/", 7)).toBeNull();
  });

  it("refuses an empty segment", () => {
    expect(normalizeSelectedPullRequestInput("", "widgets", 7)).toBeNull();
    expect(normalizeSelectedPullRequestInput("acme", "   ", 7)).toBeNull();
  });

  it("refuses a pull number that is not a positive integer", () => {
    expect(normalizeSelectedPullRequestInput("acme", "widgets", 0)).toBeNull();
    expect(normalizeSelectedPullRequestInput("acme", "widgets", -1)).toBeNull();
    expect(
      normalizeSelectedPullRequestInput("acme", "widgets", 1.5)
    ).toBeNull();
  });
});
