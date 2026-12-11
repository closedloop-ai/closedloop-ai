import {
  DropdownMenu,
  DropdownMenuContent,
} from "@repo/design-system/components/ui/dropdown-menu";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/filter-popover";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { artifactListColumnProps } from "../artifact-list-column-props";

const TOGGLE_STATUS = vi.fn();
const STATUS_GROUP: FilterMenuGroup = {
  id: "status",
  label: "Status",
  onToggle: TOGGLE_STATUS,
  options: [{ id: "todo", label: "Todo" }],
  selectedValues: [],
};

function renderInMenu(children: ReactNode) {
  return render(
    <DropdownMenu open>
      <DropdownMenuContent>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

type ColumnPropsController = Parameters<typeof artifactListColumnProps>[0];

function controllerWith(
  overrides: { setGroupBy?: ColumnPropsController["setGroupBy"] } = {}
): ColumnPropsController {
  return {
    artifactColumnWidth: 280,
    columnFilterGroups: [STATUS_GROUP],
    columnLayout: {
      columnOrder: [],
      columnWidths: {},
      movableColumnIds: [],
      resizableColumnIds: [],
      toPersistedColumnOrder: (order: readonly string[]) => [...order],
    },
    moveVisibleColumn: vi.fn(),
    setArtifactColumnWidth: vi.fn(),
    setColumnOrder: vi.fn(),
    setColumnWidths: vi.fn(),
    setGroupBy: overrides.setGroupBy ?? vi.fn(),
    setSortActive: vi.fn(),
    setSortBy: vi.fn(),
    setSortDir: vi.fn(),
    sortActive: false,
    sortBy: "name",
    sortDir: "asc",
  };
}

describe("artifactListColumnProps header actions (ISS-13167)", () => {
  it("hands the grid Move, Group and Filter from the one controller", () => {
    const setGroupBy = vi.fn();
    const controller = controllerWith({ setGroupBy });

    const { headerActions } = artifactListColumnProps(controller);

    expect(headerActions?.onMove).toBe(controller.moveVisibleColumn);
    expect(headerActions?.onGroup).toBe(setGroupBy);
    headerActions?.onGroup?.("status");
    expect(setGroupBy).toHaveBeenCalledWith("status");
  });

  it("renders the controller's filter group for its column and nothing for another", () => {
    const { headerActions } = artifactListColumnProps(controllerWith());

    expect(headerActions?.getFilterContent?.("owner")).toBeUndefined();
    renderInMenu(headerActions?.getFilterContent?.("status"));
    expect(screen.getByText("Todo")).toBeInTheDocument();
  });

  it("applies a filter picked from a header through the controller's own toggle, as the flat grid does", () => {
    const { headerActions } = artifactListColumnProps(controllerWith());
    renderInMenu(headerActions?.getFilterContent?.("status"));

    fireEvent.click(screen.getByText("Todo"));

    expect(TOGGLE_STATUS).toHaveBeenCalledWith("todo");
  });

  it("resizes a growing, unresized Name track from its rendered width only", () => {
    const width = (
      growIdentityColumn: boolean,
      artifactColumnWidthFixed: boolean
    ) =>
      artifactListColumnProps(
        { ...controllerWith(), artifactColumnWidthFixed, growIdentityColumn },
        700
      ).leadingColumnWidth;

    expect(width(true, false)).toBe(700);
    expect(width(true, true)).toBe(280);
    expect(width(false, false)).toBe(280);
    expect(
      artifactListColumnProps({
        ...controllerWith(),
        growIdentityColumn: true,
      }).leadingColumnWidth
    ).toBe(280);
  });

  it("ISS-13707 hands a header Filter submenu's open state to the host, and nothing without one", () => {
    const onColumnFilterOpenChange = vi.fn();
    const { headerActions } = artifactListColumnProps({
      ...controllerWith(),
      host: { onColumnFilterOpenChange },
    });
    headerActions?.onFilterOpenChange?.("status", true);
    expect(onColumnFilterOpenChange).toHaveBeenLastCalledWith(true);
    headerActions?.onFilterOpenChange?.("status", false);
    expect(onColumnFilterOpenChange).toHaveBeenLastCalledWith(false);
    expect(
      artifactListColumnProps(controllerWith()).headerActions
        ?.onFilterOpenChange
    ).toBeUndefined();
  });

  it("does not supply the placeholder header tooltip", () => {
    expect(artifactListColumnProps(controllerWith())).not.toHaveProperty(
      "leadingTooltip"
    );
  });

  it("persists a Name resize without counting the hierarchy inset twice", () => {
    const controller = { ...controllerWith(), growIdentityColumn: true };
    const props = artifactListColumnProps(controller, 376, 96);

    expect(props.leadingColumnWidth).toBe(376);
    props.onLeadingColumnWidthChange?.(360);
    expect(controller.setArtifactColumnWidth).toHaveBeenCalledWith(264);
  });
});
