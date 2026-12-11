import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { describe, expect, it } from "vitest";
import {
  getRankInteractionMode,
  RankInteractionMode,
  SORT_KEYS,
  SortKey,
  shouldShowRankSlot,
} from "../sort-keys";

describe("SortKey", () => {
  it("declares StackRank as a distinct sentinel value", () => {
    expect(SortKey.StackRank).toBe("stackRank");
    expect(SORT_KEYS).toContain(SortKey.StackRank);
  });

  it("covers every existing column-sort key", () => {
    expect(SORT_KEYS).toEqual([
      "stackRank",
      "title",
      "type",
      "updated",
      "assignee",
      "priority",
      "status",
      "slug",
    ]);
  });
});

describe("getRankInteractionMode", () => {
  it("returns Enabled when sort is StackRank and grouping is off", () => {
    expect(getRankInteractionMode(SortKey.StackRank, GroupByMode.None)).toBe(
      RankInteractionMode.Enabled
    );
  });

  it("returns Enabled when no explicit sort and grouping is off", () => {
    expect(getRankInteractionMode(null, GroupByMode.None)).toBe(
      RankInteractionMode.Enabled
    );
  });

  it("returns Hidden when a column sort is active", () => {
    expect(getRankInteractionMode(SortKey.Title, GroupByMode.None)).toBe(
      RankInteractionMode.Hidden
    );
    expect(getRankInteractionMode(SortKey.Status, GroupByMode.None)).toBe(
      RankInteractionMode.Hidden
    );
  });

  it("returns DisabledGrouped when grouping is active regardless of sort", () => {
    expect(getRankInteractionMode(SortKey.StackRank, GroupByMode.Status)).toBe(
      RankInteractionMode.DisabledGrouped
    );
    expect(getRankInteractionMode(SortKey.Title, GroupByMode.Priority)).toBe(
      RankInteractionMode.DisabledGrouped
    );
    expect(getRankInteractionMode(null, GroupByMode.Assignee)).toBe(
      RankInteractionMode.DisabledGrouped
    );
  });
});

describe("shouldShowRankSlot", () => {
  it("reserves a slot for Enabled and DisabledGrouped", () => {
    expect(shouldShowRankSlot(RankInteractionMode.Enabled)).toBe(true);
    expect(shouldShowRankSlot(RankInteractionMode.DisabledGrouped)).toBe(true);
  });

  it("reserves no slot for Hidden or undefined", () => {
    expect(shouldShowRankSlot(RankInteractionMode.Hidden)).toBe(false);
    expect(shouldShowRankSlot(undefined)).toBe(false);
  });
});
