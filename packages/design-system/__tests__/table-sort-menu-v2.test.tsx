import { TableSortMenu } from "@closedloop-ai/design-system/components/ui/table-sort-menu-v2";
import type { TableSortRule } from "@closedloop-ai/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;

const OPTIONS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "updated", label: "Updated" },
];

const CLEAR_SORT_LABEL = "Clear sort";
const REMOVE_SORT_LABEL = "Remove sort";
const ADD_SORT_LABEL = /Add sort/;

function SortMenuHarness({
  initial = [],
  maxSortRules,
}: {
  initial?: readonly TableSortRule[];
  maxSortRules?: number;
}) {
  const [sorts, setSorts] = useState<readonly TableSortRule[]>(initial);
  return (
    <TableSortMenu
      maxSortRules={maxSortRules}
      onClear={() => setSorts([])}
      onSort={(fieldId, direction) => setSorts([{ direction, fieldId }])}
      onSortsChange={setSorts}
      options={OPTIONS}
      sortBy={sorts[0]?.fieldId ?? null}
      sorts={sorts}
    />
  );
}

function openSortPopover(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function chooseOption(combobox: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: option }), {
    key: "Enter",
  });
}

function openAddSort() {
  fireEvent.pointerDown(screen.getByRole("button", { name: ADD_SORT_LABEL }), {
    button: 0,
    ctrlKey: false,
  });
}

describe("TableSortMenu unsorted field list", () => {
  it("opens as a single-select list of fields with the trigger icon only", () => {
    render(<SortMenuHarness />);

    const trigger = screen.getByRole("button", { name: "Sort" });
    expect(trigger.querySelector("svg")).not.toBeNull();
    openSortPopover("Sort");

    const list = screen.getByRole("menu", { name: "Sort by" });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(["Status", "Owner", "Updated"]);
    expect(
      screen
        .getAllByRole("menuitem")
        .every((item) => item.querySelector("svg") === null)
    ).toBe(true);
    expect(list).toBeInTheDocument();
  });

  it("moves focus through the list with the arrow keys", () => {
    render(<SortMenuHarness />);
    openSortPopover("Sort");
    const [status, owner, updated] = screen.getAllByRole("menuitem");
    status?.focus();

    fireEvent.keyDown(status as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(owner);
    fireEvent.keyDown(owner as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(updated);
    fireEvent.keyDown(updated as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(status);
  });

  it("turns into the applied-sorts editor when the first field is picked", () => {
    render(<SortMenuHarness />);
    openSortPopover("Sort");

    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    expect(
      screen.getByRole("button", { name: "Sorted by Status" })
    ).toHaveTextContent("Sort1");
    expect(screen.getByText("Applied sorts")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Sort 1 field" })
    ).toHaveTextContent("Status");
    expect(
      screen.getByRole("combobox", { name: "Sort 1 direction" })
    ).toHaveTextContent("Ascending");
    expect(screen.queryByRole("menu", { name: "Sort by" })).toBeNull();
  });

  it("hands keyboard focus to the new rule's field once a field is picked", () => {
    render(<SortMenuHarness />);
    openSortPopover("Sort");

    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Sort 1 field" })
    );
  });
});

describe("TableSortMenu icons (ISS-12919)", () => {
  it("keeps the trigger icon while sort field and applied-action items omit icons", () => {
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={vi.fn()}
        options={OPTIONS}
        sortBy="status"
        sorts={[{ direction: "asc", fieldId: "status" }]}
      />
    );
    const trigger = screen.getByRole("button", { name: "Sorted by Status" });
    expect(trigger.querySelector("svg")).not.toBeNull();
    openSortPopover("Sorted by Status");

    chooseOpen("Sort 1 field");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    expect(itemIcons(screen.getAllByRole("option"))).toBe(0);
    fireEvent.keyDown(screen.getAllByRole("option")[0] as HTMLElement, {
      key: "Escape",
    });
    chooseOpen("Sort 1 direction");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    expect(itemIcons(screen.getAllByRole("option"))).toBe(0);
    fireEvent.keyDown(screen.getAllByRole("option")[0] as HTMLElement, {
      key: "Escape",
    });
    openAddSort();
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(0);
    expect(itemIcons(screen.getAllByRole("menuitem"))).toBe(0);
  });

  it("draws a single cross on Remove and on Add sort's plus, as Group does", () => {
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={vi.fn()}
        options={OPTIONS}
        sortBy="status"
        sorts={[{ direction: "asc", fieldId: "status" }]}
      />
    );
    openSortPopover("Sorted by Status");

    expect(
      screen
        .getByRole("button", { name: REMOVE_SORT_LABEL })
        .querySelectorAll("svg")
    ).toHaveLength(1);
  });
});

describe("TableSortMenu ordered sorts", () => {
  it("adds a secondary field without replacing the earlier rule", () => {
    render(<SortMenuHarness />);
    openSortPopover("Sort");
    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    openAddSort();
    fireEvent.click(screen.getByRole("menuitem", { name: "Owner" }));

    expect(
      screen.getByRole("button", {
        hidden: true,
        name: "Sorted by Status, then Owner",
      })
    ).toHaveTextContent("Sort2");
  });

  it("offers Add sort only the fields no rule already uses", () => {
    render(
      <SortMenuHarness initial={[{ direction: "asc", fieldId: "status" }]} />
    );
    openSortPopover("Sorted by Status");
    openAddSort();

    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(["Owner", "Updated"]);
  });

  it("changes one rule's direction and leaves the others", () => {
    const onSortsChange = vi.fn();
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="status"
        sorts={[
          { direction: "asc", fieldId: "status" },
          { direction: "asc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");

    chooseOption("Sort 2 direction", "Descending");

    expect(onSortsChange).toHaveBeenLastCalledWith([
      { direction: "asc", fieldId: "status" },
      { direction: "desc", fieldId: "owner" },
    ]);
  });

  it("re-points a rule at another field, dropping the rule that used it", () => {
    const onSortsChange = vi.fn();
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="status"
        sorts={[
          { direction: "desc", fieldId: "status" },
          { direction: "asc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");

    chooseOption("Sort 1 field", "Updated");

    expect(onSortsChange).toHaveBeenLastCalledWith([
      { direction: "asc", fieldId: "updated" },
      { direction: "asc", fieldId: "owner" },
    ]);
  });

  it("removes one rule and clears when the last one goes", () => {
    const onClear = vi.fn();
    const onSortsChange = vi.fn();
    const { rerender } = render(
      <TableSortMenu
        onClear={onClear}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="status"
        sorts={[
          { direction: "asc", fieldId: "status" },
          { direction: "asc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");

    fireEvent.click(
      screen.getAllByRole("button", {
        name: REMOVE_SORT_LABEL,
      })[0] as HTMLElement
    );
    expect(onSortsChange).toHaveBeenLastCalledWith([
      { direction: "asc", fieldId: "owner" },
    ]);

    rerender(
      <TableSortMenu
        onClear={onClear}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="owner"
        sorts={[{ direction: "asc", fieldId: "owner" }]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: REMOVE_SORT_LABEL }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("moves a dragged rule onto another rule's place", () => {
    const onSortsChange = vi.fn();
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="status"
        sorts={[
          { direction: "asc", fieldId: "status" },
          { direction: "desc", fieldId: "owner" },
          { direction: "asc", fieldId: "updated" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner, then Updated");
    const rows = document.querySelectorAll("[data-sort-rule-index]");
    const data = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "",
      getData: (type: string) => data.get(type) ?? "",
      setData: (type: string, value: string) => data.set(type, value),
    };

    fireEvent.dragStart(rows[2] as Element, { dataTransfer });
    fireEvent.drop(rows[0] as Element, { dataTransfer });

    expect(onSortsChange).toHaveBeenLastCalledWith([
      { direction: "asc", fieldId: "updated" },
      { direction: "asc", fieldId: "status" },
      { direction: "desc", fieldId: "owner" },
    ]);
  });

  it("ignores a drop that carries no sort rule", () => {
    const onSortsChange = vi.fn();
    render(
      <TableSortMenu
        onClear={vi.fn()}
        onSortsChange={onSortsChange}
        options={OPTIONS}
        sortBy="status"
        sorts={[
          { direction: "asc", fieldId: "status" },
          { direction: "desc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");
    const rows = document.querySelectorAll("[data-sort-rule-index]");

    fireEvent.drop(rows[1] as Element, {
      dataTransfer: { getData: () => "" },
    });

    expect(onSortsChange).not.toHaveBeenCalled();
  });

  it("keeps focus on a rule's field after its field changes", () => {
    render(
      <SortMenuHarness
        initial={[
          { direction: "asc", fieldId: "status" },
          { direction: "desc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");
    screen.getByRole("combobox", { name: "Sort 2 field" }).focus();

    chooseOption("Sort 2 field", "Updated");

    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Sort 2 field" })
    );
    expect(
      screen.getByRole("combobox", { name: "Sort 2 field" })
    ).toHaveTextContent("Updated");
  });

  it("hands focus to the previous rule's field when a rule is removed", () => {
    render(
      <SortMenuHarness
        initial={[
          { direction: "asc", fieldId: "status" },
          { direction: "desc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");

    const [, secondRemove] = screen.getAllByRole("button", {
      name: REMOVE_SORT_LABEL,
    });
    if (!secondRemove) {
      throw new Error("expected a Remove button on each rule");
    }
    secondRemove.focus();
    fireEvent.click(secondRemove);

    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Sort 1 field" })
    );
  });

  it("hands focus to the new first rule when the first of two is removed", () => {
    render(
      <SortMenuHarness
        initial={[
          { direction: "asc", fieldId: "status" },
          { direction: "desc", fieldId: "owner" },
        ]}
      />
    );
    openSortPopover("Sorted by Status, then Owner");

    const [firstRemove] = screen.getAllByRole("button", {
      name: REMOVE_SORT_LABEL,
    });
    if (!firstRemove) {
      throw new Error("expected a Remove button on each rule");
    }
    firstRemove.focus();
    fireEvent.click(firstRemove);

    const field = screen.getByRole("combobox", { name: "Sort 1 field" });
    expect(document.activeElement).toBe(field);
    expect(field).toHaveTextContent("Owner");
  });

  it("hands focus to the field list when the last rule is cleared", () => {
    render(
      <SortMenuHarness initial={[{ direction: "asc", fieldId: "status" }]} />
    );
    openSortPopover("Sorted by Status");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Status" })
    );
  });

  it("clears every rule from the panel header", () => {
    const onClear = vi.fn();
    render(
      <TableSortMenu
        onClear={onClear}
        onSortsChange={vi.fn()}
        options={OPTIONS}
        sortBy="status"
        sorts={[{ direction: "asc", fieldId: "status" }]}
      />
    );
    openSortPopover("Sorted by Status");

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe("TableSortMenu rule cap", () => {
  it("offers no Add sort at the cap", () => {
    render(<SortMenuHarness maxSortRules={1} />);
    openSortPopover("Sort");
    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    expect(screen.queryByRole("button", { name: ADD_SORT_LABEL })).toBeNull();
  });

  it("replaces the rule through its field control at the cap", () => {
    render(<SortMenuHarness maxSortRules={1} />);
    openSortPopover("Sort");
    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    chooseOption("Sort 1 field", "Owner");

    expect(
      screen.getByRole("button", { name: "Sorted by Owner" })
    ).toHaveTextContent("Sort1");
  });

  it("keeps the direction control live at the cap", () => {
    render(<SortMenuHarness maxSortRules={1} />);
    openSortPopover("Sort");
    fireEvent.click(screen.getByRole("menuitem", { name: "Status" }));

    chooseOption("Sort 1 direction", "Descending");

    expect(
      screen.getByRole("combobox", { name: "Sort 1 direction" })
    ).toHaveTextContent("Descending");
  });
});

describe("TableSortMenu clearable", () => {
  it("offers the clear button, header Clear and Remove sort by default", () => {
    renderAppliedSort({});

    expect(
      screen.getByRole("button", { name: CLEAR_SORT_LABEL })
    ).toBeInTheDocument();
    openSortPopover("Sorted by Status");
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: REMOVE_SORT_LABEL })
    ).toBeInTheDocument();
  });

  it("offers none of them when the host's clear would change nothing", () => {
    renderAppliedSort({ clearable: false });

    expect(screen.queryByRole("button", { name: CLEAR_SORT_LABEL })).toBe(null);
    openSortPopover("Sorted by Status");
    expect(
      screen.getByRole("combobox", { name: "Sort 1 direction" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).toBe(null);
    expect(screen.queryByRole("button", { name: REMOVE_SORT_LABEL })).toBe(
      null
    );
  });
});

function renderAppliedSort({ clearable }: { clearable?: boolean }) {
  render(
    <TableSortMenu
      clearable={clearable}
      maxSortRules={1}
      onClear={() => undefined}
      onSortsChange={() => undefined}
      options={OPTIONS}
      sortBy="status"
      sorts={[{ direction: "asc", fieldId: "status" }]}
    />
  );
}

function chooseOpen(combobox: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: combobox }), {
    key: "Enter",
  });
}

function itemIcons(items: readonly HTMLElement[]): number {
  return items.reduce((total, item) => {
    const checked = item.getAttribute("data-state") === "checked";
    return total + item.querySelectorAll("svg").length - (checked ? 1 : 0);
  }, 0);
}
