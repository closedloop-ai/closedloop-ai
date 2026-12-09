import { TAG_COLORS } from "@repo/api/src/types/tag";
import { describe, expect, it } from "vitest";
import { tagChipClassName } from "../tag-chip";
import { TAG_COLOR_CLASSES, TAG_COLOR_PALETTE } from "../tag-color-picker";

const CANONICAL_TAG_COLORS = [
  "red",
  "rose",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "pink",
];

describe("tag colour vocabulary", () => {
  it("TAG_COLORS is exactly the canonical sixteen, in order", () => {
    expect(TAG_COLORS).toEqual(CANONICAL_TAG_COLORS);
  });

  it("the shared swatch palette covers exactly the canonical vocabulary", () => {
    expect(TAG_COLOR_PALETTE.map((swatch) => swatch.name)).toEqual(
      CANONICAL_TAG_COLORS
    );
  });

  it("the swatch class map covers exactly the canonical vocabulary", () => {
    expect(Object.keys(TAG_COLOR_CLASSES).sort()).toEqual(
      [...CANONICAL_TAG_COLORS].sort()
    );
  });

  it("gives every canonical colour its own chip classes", () => {
    const rendered = CANONICAL_TAG_COLORS.map((color) =>
      tagChipClassName(color as (typeof TAG_COLORS)[number])
    );
    expect(new Set(rendered).size).toBe(CANONICAL_TAG_COLORS.length);
  });
});
