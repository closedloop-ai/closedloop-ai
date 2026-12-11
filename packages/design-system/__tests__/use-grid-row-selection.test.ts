import { useGridRowSelection } from "@closedloop-ai/design-system/hooks/use-grid-row-selection";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string };

const VISIBLE_ROW_IDS = ["one", "two", "three", "four"];

const UNMODIFIED = { ctrlKey: false, metaKey: false, shiftKey: false };
const SHIFT = { ctrlKey: false, metaKey: false, shiftKey: true };
const CONTROL = { ctrlKey: true, metaKey: false, shiftKey: false };
const COMMAND = { ctrlKey: false, metaKey: true, shiftKey: false };

function row(id: string): Row {
  return { id };
}

describe("list row selection", () => {
  it("replaces selection on a plain click", () => {
    const { result } = renderHook(() =>
      useGridRowSelection<Row>({ visibleRowIds: VISIBLE_ROW_IDS })
    );
    act(() => result.current.onRowSelection(row("one"), UNMODIFIED));
    act(() => result.current.onRowSelection(row("two"), CONTROL));
    act(() => result.current.onRowSelection(row("three"), UNMODIFIED));
    expect([...result.current.selectedIds]).toEqual(["three"]);
  });

  it("toggles one row with Command or Control", () => {
    const { result } = renderHook(() =>
      useGridRowSelection<Row>({ visibleRowIds: VISIBLE_ROW_IDS })
    );
    act(() => result.current.onRowSelection(row("one"), UNMODIFIED));
    act(() => result.current.onRowSelection(row("two"), CONTROL));
    act(() => result.current.onRowSelection(row("two"), COMMAND));
    expect([...result.current.selectedIds]).toEqual(["one"]);
    act(() => result.current.onRowSelection(row("three"), CONTROL));
    expect([...result.current.selectedIds]).toEqual(["one", "three"]);
  });

  it("selects the inclusive rendered range while Shift is held", () => {
    const { result } = renderHook(() =>
      useGridRowSelection<Row>({ visibleRowIds: VISIBLE_ROW_IDS })
    );
    act(() => result.current.onRowSelection(row("one"), UNMODIFIED));
    act(() => result.current.onRowSelection(row("three"), SHIFT));
    expect([...result.current.selectedIds]).toEqual(["one", "two", "three"]);
  });
});

describe("list selection order", () => {
  it("slices the range from the rows the grid rendered, not the paged order", () => {
    const { result } = renderHook(() =>
      useGridRowSelection<Row>({ visibleRowIds: VISIBLE_ROW_IDS })
    );
    const rendered = [row("one"), row("four"), row("two"), row("three")];

    act(() => {
      result.current.onRowSelection(row("one"), UNMODIFIED, rendered);
    });
    act(() => {
      result.current.onRowSelection(row("four"), SHIFT, rendered);
    });

    expect([...result.current.selectedIds]).toEqual(["one", "four"]);
  });

  it("falls back to the host's order when the caller supplies none", () => {
    const { result } = renderHook(() =>
      useGridRowSelection<Row>({ visibleRowIds: VISIBLE_ROW_IDS })
    );

    act(() => {
      result.current.onRowSelection(row("one"), UNMODIFIED);
    });
    act(() => {
      result.current.onRowSelection(row("three"), SHIFT);
    });

    expect([...result.current.selectedIds]).toEqual(["one", "two", "three"]);
  });
});

describe("list selection reconciliation", () => {
  it("drops selected rows the narrowed page no longer holds", () => {
    const { rerender, result } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({ visibleRowIds }),
      { initialProps: { visibleRowIds: VISIBLE_ROW_IDS } }
    );

    act(() => {
      result.current.onRowSelection(row("one"), UNMODIFIED);
    });
    act(() => {
      result.current.onRowSelection(row("three"), SHIFT);
    });
    expect([...result.current.selectedIds]).toEqual(["one", "two", "three"]);

    rerender({ visibleRowIds: ["two", "four"] });

    expect([...result.current.selectedIds]).toEqual(["two"]);
  });

  it("drops the anchor with the rows, so clearing the filter does not revive a range from it", () => {
    const { rerender, result } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({ visibleRowIds }),
      { initialProps: { visibleRowIds: VISIBLE_ROW_IDS } }
    );

    act(() => {
      result.current.onRowSelection(row("one"), UNMODIFIED);
    });

    rerender({ visibleRowIds: ["two", "three", "four"] });
    rerender({ visibleRowIds: VISIBLE_ROW_IDS });

    act(() => {
      result.current.onRowSelection(row("three"), SHIFT);
    });

    expect([...result.current.selectedIds]).toEqual(["three"]);
  });

  it("leaves a selection alone when the row set is unchanged", () => {
    const { rerender, result } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({ visibleRowIds }),
      { initialProps: { visibleRowIds: [...VISIBLE_ROW_IDS] } }
    );

    act(() => {
      result.current.onRowSelection(row("two"), UNMODIFIED);
    });
    rerender({ visibleRowIds: [...VISIBLE_ROW_IDS] });

    expect([...result.current.selectedIds]).toEqual(["two"]);
  });

  it("uses only the grid callback while the grid is mounted", () => {
    const onChange = vi.fn();
    const selectedIds = new Set(["one", "two"]);
    const { rerender, result } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({
          controller: { onChange, selectedIds },
          reconcileVisibleRows: false,
          visibleRowIds,
        }),
      { initialProps: { visibleRowIds: VISIBLE_ROW_IDS } }
    );

    rerender({ visibleRowIds: ["two", "three"] });
    expect(onChange).not.toHaveBeenCalled();

    act(() => result.current.reconcileSelection([row("two"), row("three")]));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect([...vi.mocked(onChange).mock.calls[0]![0]]).toEqual(["two"]);
  });

  it("emits exactly one controlled change for an unmounted row-set change", () => {
    const onChange = vi.fn();
    const selectedIds = new Set(["one", "two"]);
    const { rerender } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({
          controller: { onChange, selectedIds },
          reconcileVisibleRows: true,
          visibleRowIds,
        }),
      { initialProps: { visibleRowIds: VISIBLE_ROW_IDS } }
    );

    rerender({ visibleRowIds: ["two", "three"] });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect([...vi.mocked(onChange).mock.calls[0]![0]]).toEqual(["two"]);
  });

  it("does not revive old-page ids when an async completion retains them", () => {
    const { rerender, result } = renderHook(
      ({ visibleRowIds }: { visibleRowIds: readonly string[] }) =>
        useGridRowSelection<Row>({
          reconcileVisibleRows: false,
          visibleRowIds,
        }),
      { initialProps: { visibleRowIds: ["one", "two"] } }
    );
    act(() => result.current.onRowSelection(row("one"), UNMODIFIED));
    act(() => result.current.onRowSelection(row("two"), CONTROL));

    rerender({ visibleRowIds: ["three", "four"] });
    act(() => result.current.reconcileSelection([row("three"), row("four")]));
    expect([...result.current.selectedIds]).toEqual([]);

    act(() => result.current.retainSelection(["two"]));
    rerender({ visibleRowIds: ["one", "two"] });
    act(() => result.current.reconcileSelection([row("one"), row("two")]));

    expect([...result.current.selectedIds]).toEqual([]);
  });
});
