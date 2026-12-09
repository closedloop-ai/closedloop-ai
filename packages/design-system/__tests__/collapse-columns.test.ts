import {
  COLLAPSE_EMPTY,
  type CollapseKeyExtractor,
  collapseConstantColumns,
  shouldCollapseColumn,
} from "@closedloop-ai/design-system/lib/collapse-columns";
import { describe, expect, it } from "vitest";

type Row = { id: string; status: string | null; owner: string | null };

const COLUMNS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "unmapped", label: "Unmapped" },
];

const getKey: CollapseKeyExtractor<Row> = (columnId, item) => {
  if (columnId === "status") {
    return item.status;
  }
  if (columnId === "owner") {
    return item.owner;
  }
  return;
};

const idsOf = (columns: readonly { id: string }[]) =>
  columns.map((column) => column.id);

const CONSTANT_STATUS: Row[] = [
  { id: "1", status: "open", owner: "ada" },
  { id: "2", status: "open", owner: "linus" },
];

const VARIED: Row[] = [
  { id: "1", status: "open", owner: "ada" },
  { id: "2", status: "done", owner: "linus" },
];

const EMPTY_OWNER: Row[] = [
  { id: "1", status: "open", owner: null },
  { id: "2", status: "done", owner: null },
];

describe("shouldCollapseColumn", () => {
  it("keeps every column when there are no rows", () => {
    expect(shouldCollapseColumn("status", [], getKey)).toBe(false);
  });

  it("collapses a column whose value is identical on every row", () => {
    expect(shouldCollapseColumn("status", CONSTANT_STATUS, getKey)).toBe(true);
  });

  it("keeps a column whose value varies", () => {
    expect(shouldCollapseColumn("status", VARIED, getKey)).toBe(false);
  });

  it("collapses an all-empty column under the default empty rule", () => {
    expect(shouldCollapseColumn("owner", EMPTY_OWNER, getKey)).toBe(true);
  });

  it("keeps an all-empty column when the empty rule is disabled", () => {
    expect(
      shouldCollapseColumn("owner", EMPTY_OWNER, getKey, {
        collapseEmptyColumns: false,
      })
    ).toBe(false);
  });

  it("collapses an all-empty single-row column under the empty rule", () => {
    expect(shouldCollapseColumn("owner", [EMPTY_OWNER[0]], getKey)).toBe(true);
  });

  it("keeps a single-row column that is only incidentally uniform", () => {
    expect(
      shouldCollapseColumn("status", [CONSTANT_STATUS[0]], getKey, {
        collapseEmptyColumns: false,
      })
    ).toBe(false);
  });

  it("treats undefined from the extractor as the empty sentinel", () => {
    expect(shouldCollapseColumn("unmapped", VARIED, getKey)).toBe(true);
  });

  it("distinguishes the empty sentinel from an empty-string key", () => {
    const emptyStringKeys: CollapseKeyExtractor<Row> = () => "";

    expect(
      shouldCollapseColumn("status", VARIED, emptyStringKeys, {
        collapseEmptyColumns: false,
      })
    ).toBe(true);
  });

  it("collapses on an explicit empty sentinel from the extractor", () => {
    const alwaysEmpty: CollapseKeyExtractor<Row> = () => COLLAPSE_EMPTY;

    expect(shouldCollapseColumn("status", VARIED, alwaysEmpty)).toBe(true);
  });
});

describe("collapseConstantColumns", () => {
  it("returns a copy of every column when there are no rows", () => {
    const next = collapseConstantColumns(COLUMNS, [], getKey);

    expect(idsOf(next)).toEqual(["status", "owner", "unmapped"]);
    expect(next).not.toBe(COLUMNS);
  });

  it("drops constant and empty columns while preserving the survivors' order", () => {
    const next = collapseConstantColumns(COLUMNS, CONSTANT_STATUS, getKey);

    expect(idsOf(next)).toEqual(["owner"]);
  });

  it("keeps a protected column even when its value is constant", () => {
    const next = collapseConstantColumns(
      COLUMNS,
      CONSTANT_STATUS,
      getKey,
      new Set(["status"])
    );

    expect(idsOf(next)).toContain("status");
  });

  it("keeps an unmapped column under the constant-only mode", () => {
    const next = collapseConstantColumns(COLUMNS, VARIED, getKey, undefined, {
      collapseEmptyColumns: false,
    });

    expect(idsOf(next)).toEqual(["status", "owner", "unmapped"]);
  });

  it("drops an unmapped column under the empty-rule default", () => {
    const next = collapseConstantColumns(COLUMNS, VARIED, getKey);

    expect(idsOf(next)).toEqual(["status", "owner"]);
  });

  it("never mutates the input column list", () => {
    collapseConstantColumns(COLUMNS, CONSTANT_STATUS, getKey);

    expect(idsOf(COLUMNS)).toEqual(["status", "owner", "unmapped"]);
  });
});
