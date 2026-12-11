import {
  ariaCellProps,
  ariaColumnHeaderProps,
  ariaPresentationProps,
  ariaRowGroupProps,
  ariaRowProps,
  ariaTableProps,
  FIRST_COLUMN_INDEX,
  getColumnCount,
  getDataColumnIndex,
  resolveGridColumnTracks,
} from "@closedloop-ai/design-system/lib/grid-table-aria";
import { describe, expect, it } from "vitest";

describe("column numbering", () => {
  it("starts the grid at 1-based index 1", () => {
    expect(FIRST_COLUMN_INDEX).toBe(1);
  });

  it("places the first data column immediately after the lead", () => {
    expect(getDataColumnIndex(FIRST_COLUMN_INDEX, 0)).toBe(2);
  });

  it("advances one index per data column", () => {
    expect(getDataColumnIndex(FIRST_COLUMN_INDEX, 3)).toBe(5);
  });

  it("counts the lead track plus every data column", () => {
    expect(getColumnCount(FIRST_COLUMN_INDEX, 4)).toBe(5);
  });

  it("counts the lead alone when there are no data columns", () => {
    expect(getColumnCount(FIRST_COLUMN_INDEX, 0)).toBe(1);
  });

  it("keeps the last data column's index inside the declared column count", () => {
    const dataColumnCount = 4;

    expect(getDataColumnIndex(FIRST_COLUMN_INDEX, dataColumnCount - 1)).toBe(
      getColumnCount(FIRST_COLUMN_INDEX, dataColumnCount)
    );
  });
});

describe("ariaTableProps", () => {
  it("declares the table role and column count when enabled", () => {
    expect(ariaTableProps(true, 5)).toEqual({
      "aria-colcount": 5,
      role: "table",
    });
  });

  it("emits nothing when the caller has not opted in", () => {
    expect(ariaTableProps(false, 5)).toEqual({});
  });
});

describe("ariaRowGroupProps / ariaRowProps / ariaPresentationProps", () => {
  it.each([
    ["rowgroup", ariaRowGroupProps, { role: "rowgroup" }],
    ["row", ariaRowProps, { role: "row" }],
    ["presentation", ariaPresentationProps, { role: "presentation" }],
  ])("declares the %s role when enabled", (_label, build, expected) => {
    expect(build(true)).toEqual(expected);
  });

  it.each([
    ["rowgroup", ariaRowGroupProps],
    ["row", ariaRowProps],
    ["presentation", ariaPresentationProps],
  ])("emits nothing for %s when disabled", (_label, build) => {
    expect(build(false)).toEqual({});
  });
});

describe("ariaCellProps", () => {
  it("pairs the cell role with its column index", () => {
    expect(ariaCellProps(true, 3)).toEqual({
      "aria-colindex": 3,
      role: "cell",
    });
  });

  it("omits aria-colspan for a single-track cell", () => {
    expect(ariaCellProps(true, 3)).not.toHaveProperty("aria-colspan");
  });

  it("carries a colspan for a cell that spans the whole row", () => {
    expect(ariaCellProps(true, 1, 5)).toEqual({
      "aria-colindex": 1,
      "aria-colspan": 5,
      role: "cell",
    });
  });

  it("emits nothing when disabled, even with a colspan", () => {
    expect(ariaCellProps(false, 1, 5)).toEqual({});
  });
});

describe("ariaColumnHeaderProps", () => {
  it("pairs the columnheader role with its column index", () => {
    expect(ariaColumnHeaderProps(true, 2)).toEqual({
      "aria-colindex": 2,
      role: "columnheader",
    });
  });

  it("omits aria-label when the header has a visible label", () => {
    expect(ariaColumnHeaderProps(true, 2)).not.toHaveProperty("aria-label");
  });

  it("names a header whose visible label is intentionally empty", () => {
    expect(ariaColumnHeaderProps(true, 6, "Actions")).toEqual({
      "aria-colindex": 6,
      "aria-label": "Actions",
      role: "columnheader",
    });
  });

  it("emits nothing when disabled, even with a label", () => {
    expect(ariaColumnHeaderProps(false, 6, "Actions")).toEqual({});
  });
});

describe("resolveGridColumnTracks", () => {
  it("numbers a grid with no utility track from the first track", () => {
    const { dataColumnIndex, ...rest } = resolveGridColumnTracks({
      hasLeadingUtility: false,
      dataColumnCount: 3,
    });

    expect(rest).toStrictEqual({
      hasLeadingUtility: false,
      leadingUtilityColumnIndex: undefined,
      leadColumnIndex: 1,
      columnCount: 4,
      trailingColumnIndex: undefined,
    });
    expect(typeof dataColumnIndex).toBe("function");
  });

  it("shifts every index by the utility track when one exists", () => {
    const { dataColumnIndex, ...rest } = resolveGridColumnTracks({
      hasLeadingUtility: true,
      dataColumnCount: 3,
    });

    expect(rest).toStrictEqual({
      hasLeadingUtility: true,
      leadingUtilityColumnIndex: 1,
      leadColumnIndex: 2,
      columnCount: 5,
      trailingColumnIndex: undefined,
    });
    expect(typeof dataColumnIndex).toBe("function");
  });

  it("numbers the data columns after whichever lead track it resolved", () => {
    const withUtility = resolveGridColumnTracks({
      hasLeadingUtility: true,
      dataColumnCount: 2,
    });
    const withoutUtility = resolveGridColumnTracks({
      hasLeadingUtility: false,
      dataColumnCount: 2,
    });

    expect([0, 1].map((index) => withUtility.dataColumnIndex(index))).toEqual([
      3, 4,
    ]);
    expect(
      [0, 1].map((index) => withoutUtility.dataColumnIndex(index))
    ).toEqual([2, 3]);
  });

  it("counts a caller-owned trailing track toward the column count", () => {
    const tracks = resolveGridColumnTracks({
      hasLeadingUtility: true,
      dataColumnCount: 2,
      hasTrailingTrack: true,
    });

    expect(tracks.columnCount).toBe(5);
    expect(tracks.trailingColumnIndex).toBe(5);
  });
});
