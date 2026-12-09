import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  queryGridDataRows,
  queryGridSelectableRows,
} from "@repo/design-system/lib/grid-table-v2-row-drag";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const ROWS = [
  createSessionTableRowFixture({ id: "ses-1", name: "agent/one" }),
  createSessionTableRowFixture({ id: "ses-2", name: "agent/two" }),
];

const SELECTED_BOTH = {
  onChange: () => {},
  selectedIds: new Set(["ses-1", "ses-2"]),
};

const VIEW: SessionsListViewState = {
  dateRange: DEFAULT_DATE_RANGE,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  grouping: EMPTY_TABLE_GROUPING,
  page: 0,
  scopeUserId: null,
  search: "",
  sortBy: null,
  sortDir: "desc",
  visibleColumnIds: new Set(["status"]),
};

const FAVORITES = {
  favoriteIds: new Set<string>(),
  isUnavailable: false,
  onChange: () => {},
};

const BULK_ACTIONS = [
  {
    icon: null,
    id: "archive",
    kind: "command" as const,
    label: "Archive",
    onSelect: () => {},
    undo: TableBulkActionUndo.NotImplemented,
  },
];

const BULK_BAR_NAME = /sessions selected/;

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  cleanup();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function renderSurface(
  extra: Partial<React.ComponentProps<typeof SessionsListSurfaceV2>>
) {
  restoreContainerWidth = stubContainerWidthPx(1440);
  render(
    <SessionsListSurfaceV2
      controlledView={{
        onChange: () => {},
        totalRows: ROWS.length,
        value: VIEW,
      }}
      rows={ROWS}
      selection={SELECTED_BOTH}
      usage={undefined}
      {...extra}
    />
  );
}

describe("SessionsListSurfaceV2 selection gate (ISS-9107)", () => {
  it("renders no bulk bar for a host with no bulk action or favorites", () => {
    renderSurface({});

    expect(screen.queryByRole("toolbar", { name: BULK_BAR_NAME })).toBeNull();
  });

  it("still renders the bulk bar once a host supplies favorites", () => {
    renderSurface({ favorites: FAVORITES });

    expect(screen.getByRole("toolbar", { name: BULK_BAR_NAME })).toBeVisible();
  });
});

function dataRows(): HTMLElement[] {
  return queryGridDataRows(document);
}

function selectableRows(): HTMLElement[] {
  return queryGridSelectableRows(document);
}

describe("SessionsListSurfaceV2 range-drag gate (ISS-10528)", () => {
  it("arms no row range drag for a host with no bulk action or favorites", () => {
    renderSurface({});

    expect(selectableRows()).toHaveLength(0);
    expect(dataRows()).toHaveLength(ROWS.length);
  });

  it("still arms the row range drag once a host supplies favorites", () => {
    renderSurface({ favorites: FAVORITES });

    expect(selectableRows()).toHaveLength(ROWS.length);
  });

  it("arms it for a host whose selection feeds bulk actions instead", () => {
    renderSurface({ bulkActions: BULK_ACTIONS });

    expect(selectableRows()).toHaveLength(ROWS.length);
  });

  it("arms none for a host whose bulk action list is empty", () => {
    renderSurface({ bulkActions: [] });

    expect(selectableRows()).toHaveLength(0);
    expect(dataRows()).toHaveLength(ROWS.length);
  });
});

function rowsDeclaringSelection(): HTMLElement[] {
  return dataRows().filter((row) => row.hasAttribute("aria-selected"));
}

describe("SessionsListSurfaceV2 aria-selected gate (ISS-10528)", () => {
  it("declares no selection state for a host with no bulk action or favorites", () => {
    renderSurface({});

    expect(rowsDeclaringSelection()).toHaveLength(0);
    expect(dataRows()).toHaveLength(ROWS.length);
  });

  it("still declares it once a host supplies favorites", () => {
    renderSurface({ favorites: FAVORITES });

    expect(rowsDeclaringSelection()).toHaveLength(ROWS.length);
    for (const row of rowsDeclaringSelection()) {
      expect(row).toHaveAttribute("aria-selected", "true");
    }
  });

  it("declares it for a host whose selection feeds bulk actions instead", () => {
    renderSurface({ bulkActions: BULK_ACTIONS });

    expect(rowsDeclaringSelection()).toHaveLength(ROWS.length);
  });

  it("declares none for a host whose bulk action list is empty", () => {
    renderSurface({ bulkActions: [] });

    expect(rowsDeclaringSelection()).toHaveLength(0);
    expect(dataRows()).toHaveLength(ROWS.length);
  });
});
