import { describe, expect, it } from "vitest";
import { wholeFileDiffHunk } from "../definition-install-diff";

describe("wholeFileDiffHunk", () => {
  it("keeps shared lines as context and marks removed and added lines", () => {
    expect(wholeFileDiffHunk("a\nb\nc", "a\nB\nc\nd")).toEqual({
      oldStart: 1,
      newStart: 1,
      oldLines: 3,
      newLines: 4,
      lines: [" a", "-b", "+B", " c", "+d"],
    });
  });

  it("prefixes a context line so a markdown bullet is not read as a removal", () => {
    expect(wholeFileDiffHunk("- item\nx", "- item\ny")?.lines).toEqual([
      " - item",
      "-x",
      "+y",
    ]);
  });

  it("gives up on files too large to diff, so the caller shows the text", () => {
    const big = Array.from({ length: 2100 }, (_, i) => `line ${i}`).join("\n");
    expect(wholeFileDiffHunk(big, `${big}\nmore`)).toBeNull();
  });
});
