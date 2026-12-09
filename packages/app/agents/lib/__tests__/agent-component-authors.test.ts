import { describe, expect, it } from "vitest";
import { resolveComponentAuthors } from "../agent-component-authors";

describe("resolveComponentAuthors", () => {
  it("returns collaborators when present (current server)", () => {
    expect(
      resolveComponentAuthors({
        collaborators: ["Dana Discoverer", "Edith Editor"],
        owner: "Dana Discoverer",
      })
    ).toEqual(["Dana Discoverer", "Edith Editor"]);
  });

  it("falls back to a single-element owner list when collaborators is empty", () => {
    expect(
      resolveComponentAuthors({ collaborators: [], owner: "Ada Lovelace" })
    ).toEqual(["Ada Lovelace"]);
  });

  it("does not throw on an owner-only payload that omits collaborators (version skew)", () => {
    expect(resolveComponentAuthors({ owner: "Ada Lovelace" })).toEqual([
      "Ada Lovelace",
    ]);
  });

  it("returns an empty set when neither axis has data (honest empty, never fabricated)", () => {
    expect(resolveComponentAuthors({ collaborators: [] })).toEqual([]);
    expect(resolveComponentAuthors({})).toEqual([]);
  });
});
