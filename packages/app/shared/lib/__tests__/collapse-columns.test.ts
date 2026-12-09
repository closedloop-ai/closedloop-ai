import {
  COLLAPSE_EMPTY,
  type CollapseCellKey,
  collapseConstantColumns,
  shouldCollapseColumn,
} from "@repo/design-system/lib/collapse-columns";
import { describe, expect, it } from "vitest";

type Row = { id: string; command: string; owner: string | null; count: number };

const COLUMNS = [
  { id: "command", width: "120px" },
  { id: "owner", width: "120px" },
  { id: "count", width: "80px" },
] as const;

function keyOf(columnId: string, row: Row): CollapseCellKey {
  switch (columnId) {
    case "command":
      return row.command;
    case "owner":
      return row.owner ?? COLLAPSE_EMPTY;
    default:
      return COLLAPSE_EMPTY;
  }
}

const CONSTANT_ONLY = { collapseEmptyColumns: false } as const;

describe("shouldCollapseColumn", () => {
  it("collapses a column that is constant across every visible row", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: "a", count: 1 },
      { id: "2", command: "manual", owner: "b", count: 2 },
    ];
    expect(shouldCollapseColumn("command", rows, keyOf)).toBe(true);
  });

  it("keeps a column whose value varies across rows", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: "a", count: 1 },
      { id: "2", command: "execute", owner: "b", count: 2 },
    ];
    expect(shouldCollapseColumn("command", rows, keyOf)).toBe(false);
  });

  it("collapses an empty column even for a single row (empty rule on)", () => {
    const rows: Row[] = [{ id: "1", command: "manual", owner: null, count: 1 }];
    expect(shouldCollapseColumn("owner", rows, keyOf)).toBe(true);
  });

  it("keeps an all-empty column when the empty rule is off", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: null, count: 1 },
      { id: "2", command: "manual", owner: null, count: 2 },
    ];
    expect(shouldCollapseColumn("owner", rows, keyOf, CONSTANT_ONLY)).toBe(
      false
    );
  });

  it("does NOT collapse a constant column when only one row is visible", () => {
    const rows: Row[] = [{ id: "1", command: "manual", owner: "a", count: 1 }];
    expect(shouldCollapseColumn("command", rows, keyOf)).toBe(false);
  });

  it("keeps a column with no extractor entry regardless of value", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: "a", count: 5 },
      { id: "2", command: "execute", owner: "b", count: 5 },
    ];
    expect(shouldCollapseColumn("count", rows, keyOf, CONSTANT_ONLY)).toBe(
      false
    );
  });
});

describe("collapseConstantColumns", () => {
  it("drops the constant/empty columns and keeps the rest in order (empty rule on)", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: null, count: 1 },
      { id: "2", command: "manual", owner: null, count: 2 },
    ];
    const kept = collapseConstantColumns(COLUMNS, rows, keyOf);
    expect(kept.map((column) => column.id)).toEqual([]);
  });

  it("in constant-only mode drops only the repeated non-empty column", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: null, count: 1 },
      { id: "2", command: "manual", owner: null, count: 2 },
    ];
    const kept = collapseConstantColumns(
      COLUMNS,
      rows,
      keyOf,
      undefined,
      CONSTANT_ONLY
    );
    expect(kept.map((column) => column.id)).toEqual(["owner", "count"]);
  });

  it("returns every column unchanged when there are no rows", () => {
    const kept = collapseConstantColumns(COLUMNS, [], keyOf);
    expect(kept.map((column) => column.id)).toEqual([
      "command",
      "owner",
      "count",
    ]);
  });

  it("protects columns named in keepColumnIds even when constant", () => {
    const rows: Row[] = [
      { id: "1", command: "manual", owner: "a", count: 1 },
      { id: "2", command: "manual", owner: "b", count: 2 },
    ];
    const kept = collapseConstantColumns(
      COLUMNS,
      rows,
      keyOf,
      new Set(["command"]),
      CONSTANT_ONLY
    );
    expect(kept.map((column) => column.id)).toEqual([
      "command",
      "owner",
      "count",
    ]);
  });
});
