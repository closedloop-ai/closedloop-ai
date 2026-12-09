import { usePagedBatchColumns } from "@repo/app/shared/hooks/use-paged-batch-columns";
import type { PagedBatchColumn } from "@repo/app/shared/lib/paged-list-source";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string };

const INTERACTIONS: PagedBatchColumn = {
  id: "interactions",
  columnIds: ["collaborators", "comments"],
  enabled: ({ layout, columnVisible }) => layout === "board" || columnVisible,
};
const RELATED: PagedBatchColumn = {
  id: "related",
  columnIds: ["relatedSessions"],
};
const COLUMNS = [INTERACTIONS, RELATED];

function rowId(row: Row): string {
  return row.id;
}

function renderColumns(props: {
  rows: readonly Row[];
  layout: string;
  visible: readonly string[];
}) {
  return renderHook(
    ({ rows, layout, visible }) =>
      usePagedBatchColumns({
        rows,
        rowId,
        columns: COLUMNS,
        layout,
        visibleColumnIds: new Set(visible),
      }),
    { initialProps: props }
  );
}

describe("usePagedBatchColumns (ISS-13469)", () => {
  it("AC-3: wants a read whose column is visible and not one whose columns are hidden", () => {
    const columns = renderColumns({
      rows: [{ id: "a" }],
      layout: "list",
      visible: ["comments"],
    });

    expect(columns.result.current.enabled(INTERACTIONS.id)).toBe(true);
    expect(columns.result.current.enabled(RELATED.id)).toBe(false);
  });

  it("wants no read in a list with every declared column hidden", () => {
    const columns = renderColumns({
      rows: [{ id: "a" }],
      layout: "list",
      visible: ["title"],
    });

    expect(columns.result.current.enabled(INTERACTIONS.id)).toBe(false);
    expect(columns.result.current.enabled(RELATED.id)).toBe(false);
  });

  it("lets the caller's predicate keep a board read with its columns hidden", () => {
    const columns = renderColumns({
      rows: [{ id: "a" }],
      layout: "board",
      visible: [],
    });

    expect(columns.result.current.enabled(INTERACTIONS.id)).toBe(true);
    expect(columns.result.current.enabled(RELATED.id)).toBe(false);
  });

  it("wants no read the list never declared", () => {
    const columns = renderColumns({
      rows: [{ id: "a" }],
      layout: "board",
      visible: ["relatedSessions"],
    });

    expect(columns.result.current.enabled("undeclared")).toBe(false);
  });

  it("reads the loaded rows' ids in server order, stable while they are unchanged", () => {
    const columns = renderColumns({
      rows: [{ id: "b" }, { id: "a" }],
      layout: "list",
      visible: [],
    });
    const first = columns.result.current.rowIds;
    expect(first).toEqual(["b", "a"]);

    columns.rerender({
      rows: [{ id: "b" }, { id: "a" }],
      layout: "list",
      visible: [],
    });
    expect(columns.result.current.rowIds).toBe(first);

    columns.rerender({
      rows: [{ id: "b" }, { id: "a" }, { id: "c" }],
      layout: "list",
      visible: [],
    });
    expect(columns.result.current.rowIds).toEqual(["b", "a", "c"]);
  });
});
