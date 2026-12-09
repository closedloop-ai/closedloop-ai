import { describe, expect, it } from "vitest";
import type { DocsHelpSearchHit } from "../../../../shared/docs-help-contract";
import { docsHitsToSurfaceResults } from "../docs-search-surface-results";

function hit(overrides: Partial<DocsHelpSearchHit> = {}): DocsHelpSearchHit {
  return {
    path: "guides/loops",
    title: "Loops",
    matchField: "body",
    score: 1,
    excerpt: "a loop is",
    ...overrides,
  } as DocsHelpSearchHit;
}

describe("docsHitsToSurfaceResults", () => {
  it("carries the matched field through as the row's kind label", () => {
    expect(
      docsHitsToSurfaceResults([
        hit({ matchField: "title" }),
        hit({ matchField: "heading" }),
        hit({ matchField: "body" }),
        hit({ matchField: "group" }),
      ]).map((result) => result.kindLabel)
    ).toEqual(["Title", "Section", "Body", "Group"]);
  });

  it("puts the heading slug in the key and the destination when present", () => {
    const [result] = docsHitsToSurfaceResults([
      hit({ headingSlug: "retries" }),
    ]);

    expect(result?.key).toBe("guides/loops#retries");
    const destination = new URL(result?.destination ?? "", "http://d");
    expect(destination.searchParams.get("page")).toBe("guides/loops");
    expect(destination.searchParams.get("heading")).toBe("retries");
  });

  it("omits the heading from the destination when the hit carries none", () => {
    const [result] = docsHitsToSurfaceResults([hit()]);

    expect(result?.key).toBe("guides/loops#");
    const destination = new URL(result?.destination ?? "", "http://d");
    expect(destination.searchParams.get("page")).toBe("guides/loops");
    expect(destination.searchParams.has("heading")).toBe(false);
  });

  it("reports no meta and falls back to an empty snippet", () => {
    const [result] = docsHitsToSurfaceResults([
      hit({ excerpt: undefined as unknown as string }),
    ]);

    expect(result?.meta).toBeUndefined();
    expect(result?.snippet).toBe("");
  });
});
