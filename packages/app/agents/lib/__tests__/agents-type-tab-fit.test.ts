import { describe, expect, it } from "vitest";
import { EXPECTED_TYPE_TAB_LABELS } from "../../__tests__/type-tab-strip-vocabulary";
import {
  estimateTypeTabWidthPx,
  fitTypeTabs,
  partitionTypeTabs,
  resolveVisibleTypeTabCount,
} from "../agents-type-tab-fit";

const STRIP_LABELS = EXPECTED_TYPE_TAB_LABELS;

const NARROW_ROW_CONTENT_WIDTH_PX = 390 - 32;

const WIDE_ROW_CONTENT_WIDTH_PX = 1200;

type Tab = { value: string; label: string };

function tabs(...labels: readonly string[]): Tab[] {
  return labels.map((label) => ({ value: label.toLowerCase(), label }));
}

describe("resolveVisibleTypeTabCount", () => {
  it("keeps every tab on the strip at a desktop row width", () => {
    expect(
      resolveVisibleTypeTabCount(STRIP_LABELS, WIDE_ROW_CONTENT_WIDTH_PX)
    ).toBe(STRIP_LABELS.length);
  });

  it("drops the tabs that do not fit a 390px phone row", () => {
    const visible = resolveVisibleTypeTabCount(
      STRIP_LABELS,
      NARROW_ROW_CONTENT_WIDTH_PX
    );

    expect(visible).toBeLessThan(STRIP_LABELS.length);
    expect(visible).toBeGreaterThan(1);
  });

  it("never collapses the whole strip, even below one segment's width", () => {
    expect(resolveVisibleTypeTabCount(STRIP_LABELS, 1)).toBe(1);
  });

  it("returns every tab when the row has not been measured yet", () => {
    for (const unmeasured of [0, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      expect(resolveVisibleTypeTabCount(STRIP_LABELS, unmeasured)).toBe(
        STRIP_LABELS.length
      );
    }
  });

  it("widens the visible set as the row widens", () => {
    const atNarrow = resolveVisibleTypeTabCount(
      STRIP_LABELS,
      NARROW_ROW_CONTENT_WIDTH_PX
    );
    const atMedium = resolveVisibleTypeTabCount(STRIP_LABELS, 640);

    expect(atMedium).toBeGreaterThan(atNarrow);
  });

  it("spends the last segment's reserve on the segment instead of the control", () => {
    const exactly = STRIP_LABELS.reduce(
      (total, label) => total + estimateTypeTabWidthPx(label),
      6
    );

    expect(resolveVisibleTypeTabCount(STRIP_LABELS, exactly)).toBe(
      STRIP_LABELS.length
    );
  });
});

describe("partitionTypeTabs", () => {
  it("splits at the visible count when the active tab already fits", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = partitionTypeTabs(
      all,
      3,
      (tab) => tab.value === "agents"
    );

    expect(visible.map((tab) => tab.label)).toEqual([
      "All",
      "Agents",
      "Commands",
    ]);
    expect(overflow.map((tab) => tab.label)).toEqual([
      "Skills",
      "Plugins",
      "MCPs",
      "Tools",
      "Hooks",
    ]);
  });

  it("pulls an overflowed active tab into the last visible slot", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = partitionTypeTabs(
      all,
      3,
      (tab) => tab.value === "hooks"
    );

    expect(visible.map((tab) => tab.label)).toEqual(["All", "Agents", "Hooks"]);
    expect(overflow.map((tab) => tab.label)).toEqual([
      "Commands",
      "Skills",
      "Plugins",
      "MCPs",
      "Tools",
    ]);
  });

  it("keeps the leading All segment visible when the active tab is pulled in", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible } = partitionTypeTabs(
      all,
      2,
      (tab) => tab.value === "tools"
    );

    expect(visible.map((tab) => tab.label)).toEqual(["All", "Tools"]);
  });

  it("gives the single remaining slot to the active tab, not to All", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = partitionTypeTabs(
      all,
      1,
      (tab) => tab.value === "mcps"
    );

    expect(visible.map((tab) => tab.label)).toEqual(["MCPs"]);
    expect(overflow[0]?.label).toBe("All");
  });

  it("returns an empty overflow when every tab fits", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = partitionTypeTabs(
      all,
      all.length,
      (tab) => tab.value === "hooks"
    );

    expect(visible).toHaveLength(all.length);
    expect(overflow).toEqual([]);
  });

  it("clamps a visible count past either end of the list", () => {
    const all = tabs("All", "Agents");

    expect(
      partitionTypeTabs(all, 99, () => false).visible.map((tab) => tab.label)
    ).toEqual(["All", "Agents"]);
    expect(partitionTypeTabs(all, -5, () => false)).toEqual({
      visible: [],
      overflow: all,
    });
  });
});

const GROUP_CHROME_PX = 6;
const OVERFLOW_CONTROL_PX = 68;

function pinnedStripWidthPx(labels: readonly string[], hasOverflow: boolean) {
  return (
    GROUP_CHROME_PX +
    labels.reduce((total, label) => total + estimateTypeTabWidthPx(label), 0) +
    (hasOverflow ? OVERFLOW_CONTROL_PX : 0)
  );
}

describe("fitTypeTabs", () => {
  it("keeps the pinned strip inside the row at every width and selection", () => {
    const all = tabs(...STRIP_LABELS);
    const offenders: string[] = [];

    for (let widthPx = 120; widthPx <= 1500; widthPx += 0.5) {
      for (const active of all) {
        const { visible, overflow } = fitTypeTabs(
          all,
          widthPx,
          (tab) => tab.value === active.value,
          (tab) => tab.label
        );
        const neededPx = pinnedStripWidthPx(
          visible.map((tab) => tab.label),
          overflow.length > 0
        );
        if (visible.length > 1 && neededPx > widthPx) {
          offenders.push(
            `${widthPx}px/${active.label}: needs ${neededPx}px for [${visible
              .map((tab) => tab.label)
              .join(", ")}]`
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("drops to the selected tab alone rather than clipping it", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = fitTypeTabs(
      all,
      230,
      (tab) => tab.value === "commands",
      (tab) => tab.label
    );

    expect(visible.map((tab) => tab.label)).toEqual(["Commands"]);
    expect(overflow.map((tab) => tab.label)).toContain("All");
    expect(pinnedStripWidthPx(["Commands"], true)).toBeLessThanOrEqual(230);
  });

  it("never loses, duplicates, or hides the active tab while shrinking", () => {
    const all = tabs(...STRIP_LABELS);

    for (let widthPx = 120; widthPx <= 600; widthPx += 7) {
      for (const active of all) {
        const { visible, overflow } = fitTypeTabs(
          all,
          widthPx,
          (tab) => tab.value === active.value,
          (tab) => tab.label
        );

        expect(visible).toContain(active);
        expect([...visible, ...overflow]).toHaveLength(all.length);
        expect(new Set([...visible, ...overflow]).size).toBe(all.length);
      }
    }
  });

  it("keeps the whole strip expanded on a desktop row", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = fitTypeTabs(
      all,
      WIDE_ROW_CONTENT_WIDTH_PX,
      (tab) => tab.value === "hooks",
      (tab) => tab.label
    );

    expect(visible).toHaveLength(all.length);
    expect(overflow).toEqual([]);
  });

  it("renders every tab when the row has not been measured", () => {
    const all = tabs(...STRIP_LABELS);

    for (const widthPx of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      const { visible, overflow } = fitTypeTabs(
        all,
        widthPx,
        (tab) => tab.value === "hooks",
        (tab) => tab.label
      );

      expect(visible).toHaveLength(all.length);
      expect(overflow).toEqual([]);
    }
  });

  it("still fits the narrow phone row the ticket reported", () => {
    const all = tabs(...STRIP_LABELS);
    const { visible, overflow } = fitTypeTabs(
      all,
      NARROW_ROW_CONTENT_WIDTH_PX,
      (tab) => tab.value === "all",
      (tab) => tab.label
    );

    expect(overflow.length).toBeGreaterThan(0);
    expect(
      pinnedStripWidthPx(
        visible.map((tab) => tab.label),
        true
      )
    ).toBeLessThanOrEqual(NARROW_ROW_CONTENT_WIDTH_PX);
  });
});
