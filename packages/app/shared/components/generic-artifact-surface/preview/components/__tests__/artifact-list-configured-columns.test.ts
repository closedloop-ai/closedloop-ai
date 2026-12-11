import { describe, expect, it } from "vitest";
import { placeAnchoredColumns } from "../artifact-list-configured-columns";

const ids = (columns: readonly { id: string }[]) =>
  columns.map((column) => column.id);

describe("placeAnchoredColumns", () => {
  it("moves each anchored column directly before its anchor", () => {
    const placed = placeAnchoredColumns([
      { id: "status" },
      { id: "updated" },
      { id: "tags" },
      { id: "custom" },
      { id: "branch", insertBefore: "updated" },
      { id: "dependencies", insertBefore: "tags" },
    ]);

    expect(ids(placed)).toEqual([
      "status",
      "branch",
      "updated",
      "dependencies",
      "tags",
      "custom",
    ]);
  });

  it("keeps a column in its declared slot when its anchor is not listed", () => {
    const placed = placeAnchoredColumns([
      { id: "status" },
      { id: "branch", insertBefore: "updated" },
      { id: "custom" },
    ]);

    expect(ids(placed)).toEqual(["status", "branch", "custom"]);
  });

  it("places a column anchored to an anchored column directly before it", () => {
    const placed = placeAnchoredColumns([
      { id: "status" },
      { id: "updated" },
      { id: "custom" },
      { id: "branch", insertBefore: "dependencies" },
      { id: "dependencies", insertBefore: "updated" },
    ]);

    expect(ids(placed)).toEqual([
      "status",
      "branch",
      "dependencies",
      "updated",
      "custom",
    ]);
  });

  it("keeps the columns of an anchor cycle in their declared slots", () => {
    const placed = placeAnchoredColumns([
      { id: "status" },
      { id: "a", insertBefore: "b" },
      { id: "updated" },
      { id: "b", insertBefore: "a" },
      { id: "self", insertBefore: "self" },
      { id: "lead", insertBefore: "a" },
    ]);

    expect(ids(placed)).toEqual([
      "status",
      "lead",
      "a",
      "updated",
      "b",
      "self",
    ]);
  });
});
