import { describe, expect, it } from "vitest";
import { Ungrouped } from "../stories/grid-table-v2-card-list.stories";

describe("Grid Table V2 card list toggleGroup arg", () => {
  it("collapses a group on the first toggle and reopens it on the second", () => {
    const args = Ungrouped.args;
    args?.toggleGroup?.("Active");
    expect(args?.collapsedGroups?.has("Active")).toBe(true);
    args?.toggleGroup?.("Active");
    expect(args?.collapsedGroups?.has("Active")).toBe(false);
  });
});
