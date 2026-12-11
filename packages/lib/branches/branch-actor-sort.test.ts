import { describe, expect, it } from "vitest";
import { compareOwner, compareStrings } from "./branch-actor-sort";

describe("compareOwner", () => {
  it("treats two equal owners, including two nulls, as unordered", () => {
    expect(compareOwner("ada", "ada")).toBe(0);
    expect(compareOwner(null, null)).toBe(0);
  });

  it("sorts the unattributed bucket after every named owner", () => {
    expect(compareOwner(null, "ada")).toBe(1);
    expect(compareOwner("ada", null)).toBe(-1);
  });

  it("orders named owners lexicographically", () => {
    expect(compareOwner("ada", "grace")).toBe(-1);
    expect(compareOwner("grace", "ada")).toBe(1);
  });

  it("compares by code unit so the two producers cannot disagree", () => {
    expect(compareOwner("Grace", "ada")).toBe(-1);
  });

  it("puts the unattributed bucket last when sorting a list", () => {
    expect(["grace", null, "ada"].sort(compareOwner)).toEqual([
      "ada",
      "grace",
      null,
    ]);
  });
});

describe("compareStrings", () => {
  it("treats equal keys as unordered", () => {
    expect(compareStrings("claude-opus", "claude-opus")).toBe(0);
  });

  it("orders keys by code unit", () => {
    expect(compareStrings("claude-opus", "claude-sonnet")).toBe(-1);
    expect(compareStrings("claude-sonnet", "claude-opus")).toBe(1);
  });

  it("sorts digits ahead of letters, as both producers expect", () => {
    expect(compareStrings("2026-01-01T00:00:00.000Z", "gpt-5")).toBe(-1);
  });

  it("keeps the code-unit class the ruling assigns these keys", () => {
    expect(compareStrings("ärger", "zeta")).toBe(1);
  });
});
