import { act } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "./persisted-table-view-state.test-support";

afterEach(() => {
  localStorage.clear();
});

describe("usePersistedTableViewState - the persisted round trip (ISS-9447 M4)", () => {
  const STORAGE_KEY = "test:view:web";

  function seedSavedView(view: Record<string, unknown>) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        hiddenColumns: [],
        sortDir: "asc",
        sortKey: "name",
        ...view,
      })
    );
  }

  function readSavedView(): Record<string, unknown> {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  }

  it("keeps an unrecognized columnOrder id IN STORAGE across a mount", () => {
    seedSavedView({ columnOrder: ["c", "future-column", "a"] });

    const { result } = render("web");

    expect(readSavedView().columnOrder).toEqual(["c", "a", "future-column"]);
    expect(result.current.columnOrder).toEqual(["c", "a"]);
  });

  it("keeps an unrecognized columnWidths entry IN STORAGE across a mount", () => {
    seedSavedView({ columnWidths: { a: 120, "future-column": 240 } });

    const { result } = render("web");

    expect(readSavedView().columnWidths).toEqual({
      a: 120,
      "future-column": 240,
    });
    expect(result.current.columnWidths).toEqual({ a: 120 });
  });

  it("keeps carrying an unrecognized id through an edit to the same axis", () => {
    seedSavedView({
      columnOrder: ["c", "future-column", "a"],
      hiddenColumns: ["b", "future-column"],
    });
    const { result } = render("web");

    act(() => result.current.setColumnOrder(["a", "c"]));
    act(() => result.current.toggleColumn("c"));

    expect(readSavedView().columnOrder).toEqual(["a", "c", "future-column"]);
    expect(readSavedView().hiddenColumns).toEqual(["b", "c", "future-column"]);
  });

  it("drops the carried ids on resetColumns, which the reader asked for", () => {
    seedSavedView({
      columnOrder: ["c", "future-column", "a"],
      columnWidths: { a: 120, "future-column": 240 },
      hiddenColumns: ["future-column"],
    });
    const { result } = render("web");

    act(() => result.current.resetColumns());

    expect(readSavedView().columnOrder).toEqual([]);
    expect(readSavedView().columnWidths).toEqual({});
    expect(readSavedView().hiddenColumns).toEqual([]);
  });

  it("keeps carrying the unrecognized ids across applyView, on every axis", () => {
    seedSavedView({
      columnOrder: ["c", "future-column", "a"],
      columnWidths: { a: 120, "future-column": 240 },
      hiddenColumns: ["future-column"],
    });
    const { result } = render("web");

    act(() =>
      result.current.applyView({
        columnOrder: ["b", "a"],
        extras: { revealed: false, window: "7d" },
        hiddenColumns: ["c"],
        sortDir: "asc",
        sortKey: "name",
      })
    );

    expect(readSavedView().columnOrder).toEqual(["b", "a", "future-column"]);
    expect(readSavedView().hiddenColumns).toEqual(["c", "future-column"]);
    expect(readSavedView().columnWidths).toEqual({
      a: 120,
      "future-column": 240,
    });
  });
});
