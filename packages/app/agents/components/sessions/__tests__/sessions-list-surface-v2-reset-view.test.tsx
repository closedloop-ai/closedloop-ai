import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";
import { renderWithNav } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const WIDE_MENU_NAME = "Options";
const COMPACT_MENU_NAME = "View";
const RESET_ITEM_NAME = "Reset view";
const WIDE_CONTAINER_PX = 1440;
const NARROW_CONTAINER_PX = 480;

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "ses-1",
    name: "agent/first-row",
    status: "Active",
  }),
];

function viewWith(columnIds: readonly string[]): SessionsListViewState {
  return {
    sortBy: null,
    sortDir: "asc",
    grouping: EMPTY_TABLE_GROUPING,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(columnIds),
    page: 0,
    scopeUserId: null,
  };
}

function renderSurface(
  props: Partial<React.ComponentProps<typeof SessionsListSurfaceV2>> = {}
) {
  return renderWithNav(
    <SessionsListSurfaceV2
      controlledView={{
        value: viewWith(["status"]),
        onChange: () => undefined,
      }}
      rows={ROWS}
      usage={undefined}
      {...props}
    />
  );
}

function openMenu(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name }), {
    button: 0,
    ctrlKey: false,
  });
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 Reset view", () => {
  it("reports the wide menu's reset to the host", () => {
    restoreContainerWidth = stubContainerWidthPx(WIDE_CONTAINER_PX);
    const onResetView = vi.fn();
    renderSurface({ onResetView });

    openMenu(WIDE_MENU_NAME);
    fireEvent.click(screen.getByRole("menuitem", { name: RESET_ITEM_NAME }));

    expect(onResetView).toHaveBeenCalledTimes(1);
  });

  it("reports the folded menu's reset to the host", () => {
    restoreContainerWidth = stubContainerWidthPx(NARROW_CONTAINER_PX);
    const onResetView = vi.fn();
    renderSurface({ onResetView });

    openMenu(COMPACT_MENU_NAME);
    fireEvent.click(screen.getByRole("menuitem", { name: RESET_ITEM_NAME }));

    expect(onResetView).toHaveBeenCalledTimes(1);
  });

  it("offers no reset when the host has no default view to restore", () => {
    restoreContainerWidth = stubContainerWidthPx(WIDE_CONTAINER_PX);
    renderSurface();

    openMenu(WIDE_MENU_NAME);

    expect(
      screen.queryByRole("menuitem", { name: RESET_ITEM_NAME })
    ).toBeNull();
  });
});
