import { describe, expect, it } from "vitest";
import { Harness } from "../types/agent-component.js";
import { resolveUsageHarnessFacets } from "./agent-component-harness.js";

describe("resolveUsageHarnessFacets (ISS-14341)", () => {
  it("lists the distinct harnesses of a multi-harness component, sorted", () => {
    expect(
      resolveUsageHarnessFacets(
        [Harness.Opencode, Harness.Claude, Harness.Opencode],
        null
      )
    ).toEqual({
      harness: Harness.Both,
      harnesses: [Harness.Claude, Harness.Opencode],
    });
  });

  it("ignores blank and padded values instead of reading them as a second harness", () => {
    expect(
      resolveUsageHarnessFacets([Harness.Codex, "", " codex ", null], null)
    ).toEqual({ harness: Harness.Codex });
  });

  it("falls back to the inventory harness, then claude, when usage names none", () => {
    expect(resolveUsageHarnessFacets([], " codex ")).toEqual({
      harness: Harness.Codex,
    });
    expect(resolveUsageHarnessFacets([undefined], "")).toEqual({
      harness: Harness.Claude,
    });
  });
});
