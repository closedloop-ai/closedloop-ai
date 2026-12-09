import { SESSIONS_NOUN } from "@repo/app/agents/lib/sessions-noun";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useListBulkSelection } from "../use-list-bulk-selection";

type Row = { id: string };

const SELECTED = new Set(["row-1", "row-2"]);

describe("useListBulkSelection while the host's rows are loading", () => {
  it("keeps the selection and withholds the rendered-rows reconcile until the rows load", () => {
    const onChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ rows, rowsLoading }: { rows: Row[]; rowsLoading: boolean }) =>
        useListBulkSelection<Row>({
          actions: [],
          controller: { onChange, selectedIds: SELECTED },
          enabled: true,
          noun: SESSIONS_NOUN,
          reconcileVisibleRows: true,
          rows,
          rowsLoading,
        }),
      { initialProps: { rows: [] as Row[], rowsLoading: true } }
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(result.current.gridSelection?.onRenderedItemsChange).toBeUndefined();

    rerender({ rows: [{ id: "row-2" }], rowsLoading: false });

    expect(onChange).toHaveBeenCalledWith(new Set(["row-2"]));
    expect(result.current.gridSelection?.onRenderedItemsChange).toBeTypeOf(
      "function"
    );
  });

  it("keeps a selected row whose band has not loaded, and prunes a loaded row the grid does not render", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useListBulkSelection<Row>({
        actions: [],
        controller: { onChange, selectedIds: SELECTED },
        enabled: true,
        noun: SESSIONS_NOUN,
        reconcileVisibleRows: true,
        rows: [{ id: "row-1" }, { id: "row-3" }],
        rowsIncomplete: true,
      })
    );

    expect(onChange).not.toHaveBeenCalled();

    result.current.gridSelection?.onRenderedItemsChange?.([{ id: "row-3" }]);

    expect(onChange).toHaveBeenCalledWith(new Set(["row-2"]));
  });
});
