import type { TableFiltersReturn } from "@repo/app/documents/hooks/use-table-filters";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../use-document-table-filter-ui", () => ({
  useDocumentTableFilterUi: () => ({
    controller: {
      activeChips: [],
      clearAllFilters: vi.fn(),
      clearCategoryFilter: vi.fn(),
      filters: {
        assigneeIds: [],
        priorities: [],
        projectIds: [],
        statuses: [],
        tagIds: [],
      },
    },
    viewModel: {
      hideAssignee: true,
      priorityOptions: [],
      statusOptions: [],
      tagOptions: [],
      teamMembers: [],
    },
  }),
}));

const { DocumentTableToolbar } = await import("../document-table-toolbar");

const CHIP_LABEL = "Last 90 days";
const CLEAR_ALL_LABEL = "Clear all";
const ADD_FILTER_LABEL = "Add filter";

function filtersReturn(isAnyFilterActive: boolean): TableFiltersReturn {
  return {
    isAnyFilterActive,
    filters: {
      statuses: [],
      priorities: [],
      projectIds: [],
      assigneeIds: [],
      tagIds: [],
      favoritesOnly: false,
      hideCompleted: false,
      dateRange: undefined,
    },
    setFilters: vi.fn(),
    clearAllFilters: vi.fn(),
    clearPersistedFilters: vi.fn(),
    applyFilters: (items: unknown[]) => items,
    rootItems: [],
  } as unknown as TableFiltersReturn;
}

function renderToolbar(options: {
  isAnyFilterActive: boolean;
  extraChips?: React.ReactNode;
}) {
  return render(
    <DocumentTableToolbar
      activeFiltersBarProps={{
        extraChips: options.extraChips,
        filtersReturn: filtersReturn(options.isAnyFilterActive),
        hideAssignee: true,
        showFilterControls: options.isAnyFilterActive,
        teamMembers: [],
        teamMembersError: null,
        teamMembersLoading: false,
      }}
      search={{ filterText: "", onFilterTextChange: vi.fn() }}
      tableViewMenuProps={{ view: "list", onChangeView: vi.fn() }}
    />
  );
}

afterEach(cleanup);

describe("DocumentTableToolbar surface-owned chips (FEA-1626)", () => {
  it("renders a surface chip with no facet filter active", () => {
    const onRemove = vi.fn();
    renderToolbar({
      extraChips: (
        <button
          aria-label={`Remove ${CHIP_LABEL} filter`}
          onClick={onRemove}
          type="button"
        >
          {CHIP_LABEL}
        </button>
      ),
      isAnyFilterActive: false,
    });

    expect(screen.getByText(CHIP_LABEL)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${CHIP_LABEL} filter` })
    );
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("hides the facet add/clear controls when the chip is the only reason the bar is up", () => {
    renderToolbar({
      extraChips: <span>{CHIP_LABEL}</span>,
      isAnyFilterActive: false,
    });

    expect(screen.queryByText(CLEAR_ALL_LABEL)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ADD_FILTER_LABEL })
    ).not.toBeInTheDocument();
  });

  it("keeps the bar hidden entirely when there is no chip and no active facet", () => {
    renderToolbar({ isAnyFilterActive: false });

    expect(screen.queryByText(CLEAR_ALL_LABEL)).not.toBeInTheDocument();
  });

  it("still shows the facet controls when a facet filter IS active", () => {
    renderToolbar({ isAnyFilterActive: true });

    expect(screen.getByText(CLEAR_ALL_LABEL)).toBeInTheDocument();
  });
});
