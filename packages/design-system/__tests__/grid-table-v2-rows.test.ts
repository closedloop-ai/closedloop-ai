import {
  buildSubgroupKey,
  collectRenderedGroupItems,
} from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import { describe, expect, it } from "vitest";

type Row = { id: string };

const ALPHA: Row = { id: "alpha" };
const BETA: Row = { id: "beta" };
const GAMMA: Row = { id: "gamma" };

const FLAT_GROUPS = [
  { items: [ALPHA], key: "open", label: "Open" },
  { items: [BETA], key: "done", label: "Done" },
];

const NESTED_GROUPS = [
  {
    items: [],
    key: "open",
    label: "Open",
    subgroups: [
      { items: [ALPHA], key: "high", label: "High" },
      { items: [BETA], key: "low", label: "Low" },
    ],
  },
  { items: [GAMMA], key: "done", label: "Done" },
];

describe("collectRenderedGroupItems", () => {
  it("returns every row when nothing is collapsed", () => {
    expect(collectRenderedGroupItems(FLAT_GROUPS, new Set())).toEqual([
      ALPHA,
      BETA,
    ]);
  });

  it("drops a collapsed group's rows and keeps its siblings", () => {
    expect(collectRenderedGroupItems(FLAT_GROUPS, new Set(["open"]))).toEqual([
      BETA,
    ]);
  });

  it("paints a parent's SUBGROUP rows rather than its own", () => {
    expect(collectRenderedGroupItems(NESTED_GROUPS, new Set())).toEqual([
      ALPHA,
      BETA,
      GAMMA,
    ]);
  });

  it("drops one collapsed subgroup without touching its sibling", () => {
    const collapsed = new Set([buildSubgroupKey("open", "high")]);

    expect(collectRenderedGroupItems(NESTED_GROUPS, collapsed)).toEqual([
      BETA,
      GAMMA,
    ]);
  });

  it("drops every subgroup when the PARENT is collapsed", () => {
    expect(collectRenderedGroupItems(NESTED_GROUPS, new Set(["open"]))).toEqual(
      [GAMMA]
    );
  });

  it("reads the same subgroup key the group headers write", () => {
    expect(buildSubgroupKey("open", "high")).toBe("open/high");

    expect(
      collectRenderedGroupItems(NESTED_GROUPS, new Set(["open/high"]))
    ).toEqual([BETA, GAMMA]);
  });

  it("leaves a subgroup rendered when only its bare key is collapsed", () => {
    expect(collectRenderedGroupItems(NESTED_GROUPS, new Set(["high"]))).toEqual(
      [ALPHA, BETA, GAMMA]
    );
  });
});
