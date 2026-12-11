import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import type {
  TableFilterCategory,
  TableFilterChip,
  TableFiltersController,
  TableFiltersState,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import { TableGroupMenu } from "@repo/design-system/components/ui/table-group-menu-v2";
import { TableSortMenu } from "@repo/design-system/components/ui/table-sort-menu-v2";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
  type TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

/**
 * ISS-14519: the Grid toolbar's Group, Sort and Filter controls share one
 * popover shell (`table-toolbar-popover.tsx`), extracted from the Group
 * popover: the same trigger with an attached clear, the same panel, the same
 * header with Clear while something is applied.
 *
 * - **Sort**, unsorted, is a single-select list of fields. Picking one turns
 *   the popover into the applied-sorts editor: field and direction per rule,
 *   Remove, drag to reorder, and Add sort for a tie-breaking secondary rule
 *   (only where the host's data can apply one; Artifact lists, Branches and
 *   Agents apply one rule, web Sessions stacks).
 * - **Filter** keeps its one-click filters as chips in the panel and every field
 *   filter under Add filter, where the existing submenus live unchanged.
 * - **Group** is the baseline the other two now follow.
 *
 * No controls: each story is one state of one control, chosen by name, and the
 * state lives in a host so the popover's changes land as a list's would.
 */
const meta = {
  title: "Composites/Shared/Artifact List/Table Toolbar Popover",
  tags: ["stable"],
  parameters: { controls: { disable: true } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const SortUnsorted: Story = {
  render: () => <SortHost />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Sort" })
    );
    await waitFor(() =>
      expect(body.getByRole("menuitem", { name: "Status" })).toHaveFocus()
    );
    await userEvent.keyboard("{ArrowDown}");
    await expect(body.getByRole("menuitem", { name: "Owner" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await waitFor(() =>
      expect(body.getByRole("combobox", { name: "Sort 1 field" })).toHaveFocus()
    );
    await expect(
      within(canvasElement).getByRole("button", { name: "Sorted by Status" })
    ).toBeVisible();
  },
};

export const SortApplied: Story = {
  render: () => <SortHost initial={[STATUS_ASCENDING]} />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Sorted by Status" })
    );
    await expect(body.getByText("Applied sorts")).toBeVisible();
    await expect(
      body.getByRole("combobox", { name: "Sort 1 direction" })
    ).toHaveTextContent("Ascending");
    await expect(
      body.getByRole("button", { name: ADD_SORT_PATTERN })
    ).toBeVisible();
  },
};

export const SortMultiple: Story = {
  render: () => (
    <SortHost
      initial={[STATUS_ASCENDING, { direction: "desc", fieldId: "updated" }]}
    />
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Sorted by Status, then Updated",
      })
    );
    await expect(
      body.getByRole("combobox", { name: "Sort 2 direction" })
    ).toHaveTextContent("Descending");
    await expect(
      body.getAllByRole("button", { name: "Remove sort" })
    ).toHaveLength(2);
  },
};

export const SortOneRule: Story = {
  render: () => <SortHost initial={[STATUS_ASCENDING]} maxSortRules={1} />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Sorted by Status" })
    );
    await expect(
      body.getByRole("combobox", { name: "Sort 1 field" })
    ).toBeVisible();
    await expect(
      body.queryByRole("button", { name: ADD_SORT_PATTERN })
    ).toBeNull();
  },
};

export const FilterEmpty: Story = {
  render: () => <FilterHost initial={NO_FILTERS} />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Filter" })
    );
    const quick = body.getByRole("region", { name: "Quick filters" });
    const hideCompleted = within(quick).getByRole("button", {
      name: "Hide completed items",
    });
    await expect(hideCompleted).toHaveAttribute("aria-pressed", "false");
    hideCompleted.focus();
    await userEvent.keyboard(" ");
    await expect(hideCompleted).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(body.getByRole("button", { name: "Add filter" }));
    await expect(body.getByRole("menuitem", { name: "Status" })).toBeVisible();
  },
};

export const FilterApplied: Story = {
  render: () => <FilterHost initial={APPLIED_FILTERS} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      canvas.getByRole("button", { name: "Filter" })
    ).toHaveTextContent("Filter2");
    await userEvent.click(canvas.getByRole("button", { name: "Filter" }));
    await userEvent.click(body.getByRole("button", { name: "Clear" }));
    await expect(
      canvas.getByRole("button", { name: "Filter" })
    ).toHaveTextContent("Filter");
  },
};

export const GroupEmpty: Story = {
  render: () => <GroupHost initial={EMPTY_TABLE_GROUPING} />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Group" })
    );
    await expect(
      body.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeVisible();
  },
};

export const GroupApplied: Story = {
  render: () => <GroupHost initial={GROUPED_BY_STATUS} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      canvas.getByRole("button", { name: "Clear groups" })
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Groups: 1" }));
    await expect(body.getByRole("button", { name: "Clear" })).toBeVisible();
  },
};

function SortHost({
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
      onSortsChange={setSorts}
      options={FIELDS}
      sortBy={sorts[0]?.fieldId ?? null}
      sorts={sorts}
    />
  );
}

function GroupHost({ initial }: { initial: TableGroupingState }) {
  const [grouping, setGrouping] = useState(initial);
  return (
    <TableGroupMenu
      grouping={grouping}
      onGroupingChange={setGrouping}
      options={FIELDS}
    />
  );
}

function FilterHost({ initial }: { initial: TableFiltersState }) {
  const [filters, setFilters] = useState(initial);
  const controller = useMemo(
    () => filtersController(filters, setFilters),
    [filters]
  );
  return (
    <FilterPopover
      controller={controller}
      onClear={controller.clearAllFilters}
      viewModel={VIEW_MODEL}
    />
  );
}

function filtersController(
  filters: TableFiltersState,
  setFilters: (update: (prev: TableFiltersState) => TableFiltersState) => void
): TableFiltersController {
  const toggle = (values: string[], value: string) =>
    values.includes(value)
      ? values.filter((current) => current !== value)
      : [...values, value];
  return {
    activeChips: activeChips(filters),
    clearAllFilters: () => setFilters(() => NO_FILTERS),
    clearCategoryFilter: (category) =>
      setFilters((prev) => clearCategory(prev, category)),
    filters,
    setDateFilter: (date) => setFilters((prev) => ({ ...prev, date })),
    toggleAssignToMe: () =>
      setFilters((prev) => ({ ...prev, assignToMe: !prev.assignToMe })),
    toggleAssignee: (id) =>
      setFilters((prev) => ({
        ...prev,
        assigneeIds: toggle(prev.assigneeIds, id),
      })),
    toggleFavoritesOnly: () =>
      setFilters((prev) => ({ ...prev, favoritesOnly: !prev.favoritesOnly })),
    toggleHideCompletedItems: () =>
      setFilters((prev) => ({
        ...prev,
        hideCompletedItems: !prev.hideCompletedItems,
      })),
    togglePriority: (priority) =>
      setFilters((prev) => ({
        ...prev,
        priorities: toggle(prev.priorities, priority),
      })),
    toggleStatus: (status) =>
      setFilters((prev) => ({
        ...prev,
        statuses: toggle(prev.statuses, status),
      })),
    toggleTag: (tagId) =>
      setFilters((prev) => ({ ...prev, tagIds: toggle(prev.tagIds, tagId) })),
  };
}

function clearCategory(
  filters: TableFiltersState,
  category: TableFilterCategory
): TableFiltersState {
  switch (category) {
    case "assignee":
      return { ...filters, assigneeIds: [], assignToMe: false };
    case "status":
      return { ...filters, statuses: [] };
    case "priority":
      return { ...filters, priorities: [] };
    case "date":
      return { ...filters, date: null };
    case "hideCompleted":
      return { ...filters, hideCompletedItems: false };
    case "favorites":
      return { ...filters, favoritesOnly: false };
    case "tags":
      return { ...filters, tagIds: [] };
    default:
      return filters;
  }
}

function activeChips(filters: TableFiltersState): TableFilterChip[] {
  const chips: TableFilterChip[] = [];
  if (filters.statuses.length > 0) {
    chips.push({ category: "status", label: "Status" });
  }
  if (filters.hideCompletedItems) {
    chips.push({ category: "hideCompleted", label: "Hide completed items" });
  }
  return chips;
}

const ADD_SORT_PATTERN = /Add sort/;

const FIELDS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "priority", label: "Priority" },
  { id: "updated", label: "Updated" },
];

const STATUS_ASCENDING: TableSortRule = { direction: "asc", fieldId: "status" };

const GROUPED_BY_STATUS: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

const NO_FILTERS: TableFiltersState = {
  assigneeIds: [],
  assignToMe: false,
  date: null,
  favoritesOnly: false,
  hideCompletedItems: false,
  priorities: [],
  statuses: [],
  tagIds: [],
};

const APPLIED_FILTERS: TableFiltersState = {
  ...NO_FILTERS,
  hideCompletedItems: true,
  statuses: ["in-progress"],
};

const VIEW_MODEL: TableFiltersViewModel = {
  currentUser: { id: "user-ada", name: "Ada Lovelace" },
  priorityOptions: [
    { id: "high", label: "High" },
    { id: "medium", label: "Medium" },
    { id: "low", label: "Low" },
  ],
  statusOptions: [
    { id: "todo", label: "Todo" },
    { id: "in-progress", label: "In Progress" },
    { id: "done", label: "Done" },
  ],
  teamMembers: [
    { id: "user-ada", label: "Ada Lovelace" },
    { id: "user-grace", label: "Grace Hopper" },
  ],
};
