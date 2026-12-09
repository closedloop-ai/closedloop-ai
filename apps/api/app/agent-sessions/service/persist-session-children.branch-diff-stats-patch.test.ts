import { describe, expect, it } from "vitest";
import { applyBranchDiffStatsPatch } from "./persist-session-children";

describe("applyBranchDiffStatsPatch", () => {
  it("clears all four branch_* columns to null when branchDiffStats is explicitly null", () => {
    const patch: Parameters<typeof applyBranchDiffStatsPatch>[0] = {};

    applyBranchDiffStatsPatch(patch, null);

    expect(patch).toEqual({
      branchLinesAdded: null,
      branchLinesRemoved: null,
      branchFilesChanged: null,
      branchLocSource: null,
    });
  });
});
