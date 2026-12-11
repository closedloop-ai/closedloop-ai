import { describe, expect, it } from "vitest";
import { mergeGitHubFields } from "./merge";

describe("GitHub three-way field reconciliation", () => {
  it("combines independent changes without overwriting local work", () => {
    expect(
      mergeGitHubFields(
        { title: "old", body: "old" },
        { title: "local", body: "old" },
        { title: "old", body: "remote" }
      )
    ).toEqual({ merged: { title: "local", body: "remote" }, conflicts: {} });
  });
  it("retains both competing edits and the local value", () => {
    expect(
      mergeGitHubFields(
        { title: "old" },
        { title: "local" },
        { title: "remote" }
      )
    ).toEqual({
      merged: { title: "local" },
      conflicts: { title: { local: "local", remote: "remote" } },
    });
  });
  it("accepts converged retries without a conflict", () => {
    expect(
      mergeGitHubFields({ title: "old" }, { title: "same" }, { title: "same" })
        .conflicts
    ).toEqual({});
  });
  it("preserves source removals separately from explicit null", () => {
    expect(mergeGitHubFields({ value: "old" }, { value: "old" }, {})).toEqual({
      merged: {},
      conflicts: {},
    });
    expect(
      mergeGitHubFields({ value: "old" }, { value: "old" }, { value: null })
    ).toEqual({ merged: { value: null }, conflicts: {} });
  });
});
