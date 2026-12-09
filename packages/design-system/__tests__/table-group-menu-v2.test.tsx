import { TableGroupMenu } from "@closedloop-ai/design-system/components/ui/table-group-menu-v2";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@closedloop-ai/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const GROUP_OPTIONS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];

const GROUPED: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: EMPTY_TABLE_GROUPING.secondary,
};

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const OPTIONS_LABEL = "Primary group options";
const SHOW_EMPTY_LABEL = "Show empty groups";
const RE_GROUPED_TRIGGER = /^Groups: 1/;

describe("TableGroupMenu empty-group action", () => {
  it("offers it by default, and toggles the level it belongs to", async () => {
    const onGroupingChange = vi.fn();
    renderMenu({ onGroupingChange });

    fireEvent.pointerDown(screen.getByRole("button", { name: OPTIONS_LABEL }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: SHOW_EMPTY_LABEL })
    );

    expect(onGroupingChange).toHaveBeenCalledWith({
      ...GROUPED,
      primary: { ...GROUPED.primary, showEmptyGroups: true },
    });
  });

  it("withholds it when the caller opts out, keeping the rest of the level", () => {
    renderMenu({ allowEmptyGroups: false });

    expect(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Primary group order" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: OPTIONS_LABEL })).toBe(null);
  });
});

describe("TableGroupMenu level and order caps", () => {
  it("offers a subgroup and a group order by default", () => {
    renderMenu({});

    expect(
      screen.getByRole("button", { name: ADD_SUBGROUP_PATTERN })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Primary group order" })
    ).toBeInTheDocument();
  });

  it("offers no subgroup to a one-level surface, keeping the level", () => {
    renderMenu({ maxGroupLevels: 1 });

    expect(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ADD_SUBGROUP_PATTERN })
    ).toBeNull();
  });

  it("offers no level reorder to a one-level surface", () => {
    renderMenu({ maxGroupLevels: 1 });
    const level = screen
      .getByRole("combobox", { name: "Primary grouping field" })
      .closest("[draggable]");

    expect(level).toHaveAttribute("draggable", "false");
  });

  it("keeps the level reorder by default", () => {
    renderMenu({});
    const level = screen
      .getByRole("combobox", { name: "Primary grouping field" })
      .closest("[draggable]");

    expect(level).toHaveAttribute("draggable", "true");
  });

  it("offers no group order to a fixed-order surface, keeping the field", () => {
    renderMenu({ groupOrderable: false });

    expect(
      screen.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Primary group order" })
    ).toBeNull();
  });
});

const ADD_SUBGROUP_PATTERN = /Add subgroup/;

function renderMenu({
  allowEmptyGroups,
  groupOrderable,
  maxGroupLevels,
  onGroupingChange = () => undefined,
}: {
  allowEmptyGroups?: boolean;
  groupOrderable?: boolean;
  maxGroupLevels?: 1 | 2;
  onGroupingChange?: (next: TableGroupingState) => void;
}) {
  const result = render(
    <TableGroupMenu
      allowEmptyGroups={allowEmptyGroups}
      grouping={GROUPED}
      groupOrderable={groupOrderable}
      maxGroupLevels={maxGroupLevels}
      onGroupingChange={onGroupingChange}
      options={GROUP_OPTIONS}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: RE_GROUPED_TRIGGER }));
  return result;
}
