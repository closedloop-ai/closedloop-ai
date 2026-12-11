import {
  routeRowSelectionChange,
  useDocumentsLegacyRowSelection,
} from "@repo/app/documents/hooks/use-documents-legacy-row-selection";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const NO_MODIFIERS = { ctrlKey: false, metaKey: false, shiftKey: false };
const ROW_IDS = ["a", "b", "c", "d"];

function setup(initial: string[] = []) {
  const replaceSelection = vi.fn();
  const selectedIds = new Set(initial);
  const hook = renderHook(() =>
    useDocumentsLegacyRowSelection({
      paintedRowIds: ROW_IDS,
      replaceSelection,
      selectedIds,
    })
  );
  return { hook, replaceSelection };
}

describe("routeRowSelectionChange", () => {
  function route(
    overrides: Partial<Parameters<typeof routeRowSelectionChange>[0]>
  ) {
    const onRowSelection = vi.fn();
    const toggleRowSelection = vi.fn();
    const row = { id: "r" };
    routeRowSelectionChange({
      checked: true,
      isSelected: false,
      modifiers: undefined,
      onRowSelection,
      row,
      toggleRowSelection,
      ...overrides,
    });
    return { onRowSelection, row, toggleRowSelection };
  }

  it.each(["shiftKey", "ctrlKey", "metaKey"] as const)(
    "routes a %s chord to onRowSelection with renderedRows",
    (key) => {
      const modifiers = { ...NO_MODIFIERS, [key]: true };
      const renderedRows = [{ id: "r" }];
      const { onRowSelection, row, toggleRowSelection } = route({
        modifiers,
        renderedRows,
        checked: false,
        isSelected: false,
      });
      expect(onRowSelection).toHaveBeenCalledWith(row, modifiers, renderedRows);
      expect(toggleRowSelection).not.toHaveBeenCalled();
    }
  );

  it("toggles when unmodified and checked differs from selection", () => {
    const { onRowSelection, row, toggleRowSelection } = route({
      modifiers: NO_MODIFIERS,
    });
    expect(toggleRowSelection).toHaveBeenCalledWith(row);
    expect(onRowSelection).not.toHaveBeenCalled();
  });

  it("toggles when modifiers are undefined and uncheck differs", () => {
    const { toggleRowSelection } = route({ checked: false, isSelected: true });
    expect(toggleRowSelection).toHaveBeenCalledTimes(1);
  });

  it("does nothing when unmodified and checked equals selection", () => {
    const { onRowSelection, toggleRowSelection } = route({
      checked: true,
      isSelected: true,
      modifiers: NO_MODIFIERS,
    });
    expect(toggleRowSelection).not.toHaveBeenCalled();
    expect(onRowSelection).not.toHaveBeenCalled();
  });
});

describe("useDocumentsLegacyRowSelection", () => {
  it("selects an unselected row on a bare check", () => {
    const { hook, replaceSelection } = setup();
    act(() => hook.result.current("b", true));
    expect(replaceSelection).toHaveBeenCalledTimes(1);
    expect(selectionAt(replaceSelection, 0)).toEqual(["b"]);
  });

  it("deselects a selected row on a bare uncheck", () => {
    const { hook, replaceSelection } = setup(["a", "b"]);
    act(() => hook.result.current("a", false, NO_MODIFIERS));
    expect(selectionAt(replaceSelection, 0)).toEqual(["b"]);
  });

  it("ignores a bare check on an already selected row", () => {
    const { hook, replaceSelection } = setup(["a"]);
    act(() => hook.result.current("a", true));
    expect(replaceSelection).not.toHaveBeenCalled();
  });

  it("spans painted order on a shift range from the anchor", () => {
    const { hook, replaceSelection } = setup();
    act(() => hook.result.current("a", true));
    act(() =>
      hook.result.current("c", true, { ...NO_MODIFIERS, shiftKey: true })
    );
    expect(replaceSelection).toHaveBeenCalledTimes(2);
    expect(selectionAt(replaceSelection, 1).sort()).toEqual(["a", "b", "c"]);
  });

  it("applies a ctrl chord through the shared selection model", () => {
    const { hook, replaceSelection } = setup(["a"]);
    act(() =>
      hook.result.current("c", true, { ...NO_MODIFIERS, ctrlKey: true })
    );
    expect(selectionAt(replaceSelection, 0).sort()).toEqual(["a", "c"]);
  });
});

function selectionAt(
  mock: ReturnType<typeof vi.fn>,
  callIndex: number
): string[] {
  const arg: unknown = mock.mock.calls[callIndex]?.[0];
  if (!(arg instanceof Set)) {
    throw new Error("replaceSelection was not called with a Set");
  }
  return [...arg];
}
