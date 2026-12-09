import { TAG_COLOR_LABEL_HEX } from "@repo/api/src/types/pull-request-label";
import { TagColor } from "@repo/api/src/types/tag";
import { describe, expect, it } from "vitest";
import { mergeGitHubMembershipSet, sourceLabelColor } from "./label-projection";

describe("source labels and native tags", () => {
  it("preserves independent additions and deletions on both sides", () => {
    expect(
      mergeGitHubMembershipSet(
        ["old", "keep"],
        ["keep", "local"],
        ["old", "remote"]
      )
    ).toEqual(["local", "remote"]);
  });
  it("preserves local-only additions on a source replay", () => {
    expect(
      mergeGitHubMembershipSet(["source"], ["source", "local"], ["source"])
    ).toEqual(["source", "local"]);
  });
  it("projects exact native palette colors without changing stored source", () => {
    expect(sourceLabelColor(TAG_COLOR_LABEL_HEX[TagColor.Green])).toBe(
      TagColor.Green
    );
  });
  it("rejects an impossible provider color at its boundary", () => {
    expect(() => sourceLabelColor("invalid")).toThrow();
  });
});
