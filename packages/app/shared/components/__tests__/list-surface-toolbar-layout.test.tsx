import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "@repo/app/shared/lib/facet-filter";
import type { FilterFacetGroup } from "@repo/design-system/components/ui/table-filters";
import {
  EMPTY_TABLE_GROUPING,
  type TableToggleOption,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { TableDateRangeOption } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ListSurfaceToolbar } from "../list-surface-toolbar";
import { ListSurfaceToolbarLayout } from "../list-surface-toolbar-layout";
import type { ListSurfaceSortGrouping } from "../list-surface-toolbar-parts";
import {
  LIST_TOOLBAR_ADD_FIELD_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "../list-toolbar-copy";

const COLUMNS: readonly TableToggleOption[] = [{ key: "a", label: "Alpha" }];
const FIELD_OPTIONS = [{ id: "a", label: "Alpha" }];
const DATE_OPTIONS: readonly TableDateRangeOption[] = [
  { label: "Last 7 days", value: "7d" },
  { label: "Last 30 days", value: "30d" },
];
const DATE_RANGE_GROUP_LABEL = "Window";
const FILTER_POPOVER_TEXT = "filter-popover-slot";

const SORT_ONLY: ListSurfaceSortGrouping = {
  onClearSort: () => undefined,
  onSort: () => undefined,
  sortBy: null,
  sortOptions: FIELD_OPTIONS,
};

const SORT_AND_GROUP: ListSurfaceSortGrouping = {
  ...SORT_ONLY,
  grouping: EMPTY_TABLE_GROUPING,
  groupOptions: FIELD_OPTIONS,
  onGroupingChange: () => undefined,
};

afterEach(cleanup);

type LayoutProps = ComponentProps<typeof ListSurfaceToolbarLayout>;

function renderLayout(overrides: Partial<LayoutProps> = {}) {
  render(
    <ListSurfaceToolbarLayout
      columns={COLUMNS}
      filterPopover={<span>{FILTER_POPOVER_TEXT}</span>}
      onToggleColumn={() => undefined}
      visibleColumnIds={new Set(["a"])}
      {...overrides}
    />
  );
}

function buttonNames(): string[] {
  return screen
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

describe("ListSurfaceToolbarLayout wide slot", () => {
  it("renders Sort, Group, Options and Add field when every piece is supplied", () => {
    const onAddField = vi.fn();
    renderLayout({
      mode: "expanded",
      onAddField,
      sortGrouping: SORT_AND_GROUP,
    });
    expect(buttonNames()).toEqual([
      "Sort",
      "Group",
      "Options",
      LIST_TOOLBAR_ADD_FIELD_LABEL,
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: LIST_TOOLBAR_ADD_FIELD_LABEL })
    );
    expect(onAddField).toHaveBeenCalledTimes(1);
  });

  it("drops Sort but keeps Group when sort is placed in the compact fold only", () => {
    renderLayout({
      mode: "expanded",
      sortGrouping: SORT_AND_GROUP,
      sortPlacement: "compact",
    });
    expect(buttonNames()).toEqual(["Group", "Options"]);
  });

  it("renders Sort without Group when the grouping trio is incomplete", () => {
    renderLayout({
      mode: "expanded",
      sortGrouping: { ...SORT_AND_GROUP, onGroupingChange: undefined },
    });
    expect(buttonNames()).toEqual(["Sort", "Options"]);
  });

  it("renders only Options with no sort cluster and no Add field", () => {
    renderLayout({ mode: "expanded" });
    expect(buttonNames()).toEqual(["Options"]);
  });

  it("labels the layout toggle segments in the wide slot", () => {
    renderLayout({
      layoutToggle: { onChange: () => undefined, value: "list" },
      mode: "expanded",
    });
    expect(screen.getByRole("radio", { name: "List view" })).toHaveTextContent(
      "List"
    );
  });
});

describe("ListSurfaceToolbarLayout compact slot", () => {
  it("folds sort and grouping into the View menu instead of Options", () => {
    renderLayout({
      mode: "compact",
      onAddField: () => undefined,
      sortGrouping: SORT_AND_GROUP,
    });
    expect(buttonNames()).toEqual(["View"]);
  });

  it("renders Options when there is no sort cluster to fold", () => {
    renderLayout({ mode: "compact" });
    expect(buttonNames()).toEqual(["Options"]);
  });

  it("renders the layout toggle icon-only", () => {
    renderLayout({
      layoutToggle: { onChange: () => undefined, value: "board" },
      mode: "compact",
    });
    expect(screen.getByRole("radio", { name: "List view" })).toHaveTextContent(
      ""
    );
  });
});

describe("ListSurfaceToolbarLayout leading and frame", () => {
  it("renders the date toggle only when value, options and handler are all set", () => {
    const onDateRangeChange = vi.fn();
    renderLayout({
      dateRange: "7d",
      dateRangeLabel: DATE_RANGE_GROUP_LABEL,
      dateRangeOptions: DATE_OPTIONS,
      mode: "expanded",
      onDateRangeChange,
    });
    expect(screen.getByRole("radio", { name: "Last 7 days" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Last 30 days" }));
    expect(onDateRangeChange).toHaveBeenCalledWith("30d");
  });

  it("renders the date toggle for an empty-string range", () => {
    renderLayout({
      dateRange: "",
      dateRangeLabel: DATE_RANGE_GROUP_LABEL,
      dateRangeOptions: DATE_OPTIONS,
      mode: "expanded",
      onDateRangeChange: () => undefined,
    });
    expect(
      screen.getByRole("radio", { name: "Last 7 days" })
    ).not.toBeChecked();
  });

  it.each([
    ["the value", { dateRange: undefined }],
    ["the options", { dateRangeOptions: undefined }],
    ["the handler", { onDateRangeChange: undefined }],
  ])("omits the date toggle without %s", (_name, missing) => {
    renderLayout({
      dateRange: "7d",
      dateRangeLabel: DATE_RANGE_GROUP_LABEL,
      dateRangeOptions: DATE_OPTIONS,
      mode: "expanded",
      onDateRangeChange: () => undefined,
      ...missing,
    });
    expect(screen.queryByRole("radio", { name: "Last 7 days" })).toBeNull();
  });

  it("draws the bordered band only when framed", () => {
    renderLayout({ framed: true });
    expect(
      screen.getByText(FILTER_POPOVER_TEXT).closest(".border-b.px-4.py-3")
    ).not.toBeNull();
    cleanup();
    renderLayout();
    expect(
      screen.getByText(FILTER_POPOVER_TEXT).closest(".border-b.px-4.py-3")
    ).toBeNull();
  });
});

const STATUS_GROUP: FilterFacetGroup = {
  id: "status",
  label: "Status",
  options: [{ id: "open", label: "Open" }],
  selectedValues: [],
  onToggle: () => undefined,
};

describe("ListSurfaceToolbar", () => {
  function renderToolbar(
    overrides: Partial<ComponentProps<typeof ListSurfaceToolbar>> = {}
  ) {
    render(
      <ListSurfaceToolbar
        columns={COLUMNS}
        filterController={NOOP_TABLE_FILTERS_CONTROLLER}
        filterViewModel={buildFacetOnlyFiltersViewModel([STATUS_GROUP])}
        mode="expanded"
        onToggleColumn={() => undefined}
        visibleColumnIds={new Set(["a"])}
        {...overrides}
      />
    );
  }

  it("renders the free-text search when a search control is supplied", () => {
    const onChange = vi.fn();
    renderToolbar({ search: { onChange, value: "" } });
    fireEvent.change(
      screen.getByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL }),
      { target: { value: "plan" } }
    );
    expect(onChange).toHaveBeenCalledWith("plan");
  });

  it("omits the search without a search control", () => {
    renderToolbar();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });
});
