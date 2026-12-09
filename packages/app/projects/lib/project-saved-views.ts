import {
  TableDateFilterField,
  TableDatePreset,
} from "@repo/design-system/components/ui/filter-popover";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { SavedViewCollection } from "@repo/design-system/lib/table-saved-views";
import { z } from "zod";
import { isDateRange } from "../../shared/lib/format-utils";
import {
  PERSISTED_COLUMN_WIDTHS_SCHEMA,
  PERSISTED_STRING_ARRAY_SCHEMA,
} from "../../shared/lib/view-state-axes";
import type {
  ProjectGroupOrder,
  ProjectLayout,
  ProjectSummaryFilters,
} from "./project-summary-view";

export type ProjectViewState = {
  columnOrder: string[];
  columnWidths: Record<string, number>;
  dateRange?: string;
  filters: ProjectSummaryFilters;
  groupBy: string;
  groupOrder: ProjectGroupOrder;
  layout: ProjectLayout;
  leadingColumnWidth: number;
  secondaryGroupBy: string;
  secondaryGroupOrder: ProjectGroupOrder;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  sortActive: boolean;
  sortBy: string;
  sortDir: SortDirection;
  visibleColumnIds: string[];
};

export type ProjectColumnPreferences = {
  columnOrder: string[];
  columnWidths: Record<string, number>;
  hiddenColumnIds: string[];
  leadingColumnWidth: number;
};

const GROUP_ORDER_SCHEMA = z.enum(["asc", "custom", "desc"]);
const SORT_DIRECTION_SCHEMA = z.enum(["asc", "desc"]);
const POSITIVE_WIDTH_SCHEMA = z.number().int().positive();

const DATE_FILTER_SCHEMA = z
  .object({
    field: z.enum([
      TableDateFilterField.CreatedAt,
      TableDateFilterField.UpdatedAt,
    ]),
    preset: z.enum([
      TableDatePreset.Last24h,
      TableDatePreset.Last7d,
      TableDatePreset.Last30d,
      TableDatePreset.Last3m,
      TableDatePreset.Custom,
    ]),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
  })
  .nullable();

const FILTERS_SCHEMA = z.object({
  assigneeIds: PERSISTED_STRING_ARRAY_SCHEMA,
  assignToMe: z.boolean(),
  date: DATE_FILTER_SCHEMA,
  favoritesOnly: z.boolean(),
  hideCompletedItems: z.boolean(),
  priorities: PERSISTED_STRING_ARRAY_SCHEMA,
  statuses: PERSISTED_STRING_ARRAY_SCHEMA,
  tagIds: PERSISTED_STRING_ARRAY_SCHEMA,
});

const ARRANGEMENT_SCHEMA = z.object({
  columnOrder: PERSISTED_STRING_ARRAY_SCHEMA,
  columnWidths: PERSISTED_COLUMN_WIDTHS_SCHEMA,
  dateRange: z.string().refine(isDateRange).optional(),
  filters: FILTERS_SCHEMA,
  groupBy: z.string(),
  groupOrder: GROUP_ORDER_SCHEMA,
  layout: z.enum(["board", "list"]),
  leadingColumnWidth: POSITIVE_WIDTH_SCHEMA,
  secondaryGroupBy: z.string(),
  secondaryGroupOrder: GROUP_ORDER_SCHEMA,
  showEmptyGroups: z.boolean(),
  showEmptySubgroups: z.boolean(),
  sortActive: z.boolean(),
  sortBy: z.string(),
  sortDir: SORT_DIRECTION_SCHEMA,
  visibleColumnIds: PERSISTED_STRING_ARRAY_SCHEMA,
});

const COLLECTION_SCHEMA = z.object({
  activeViewId: z.string().nullable().catch(null),
  views: z
    .array(
      z.object({
        arrangement: ARRANGEMENT_SCHEMA,
        id: z.string(),
        name: z.string(),
      })
    )
    .catch([]),
});

const COLUMN_PREFERENCES_SCHEMA = z.object({
  columnOrder: PERSISTED_STRING_ARRAY_SCHEMA,
  columnWidths: PERSISTED_COLUMN_WIDTHS_SCHEMA,
  hiddenColumnIds: PERSISTED_STRING_ARRAY_SCHEMA,
  leadingColumnWidth: POSITIVE_WIDTH_SCHEMA,
});

export function parseProjectSavedViews(
  input: unknown
): SavedViewCollection<ProjectViewState> | undefined {
  const result = COLLECTION_SCHEMA.safeParse(input);
  if (!result.success) {
    return;
  }
  const views = result.data
    .views as SavedViewCollection<ProjectViewState>["views"];
  const activeViewId = result.data.activeViewId;
  const activeExists =
    activeViewId !== null && views.some((view) => view.id === activeViewId);
  return { activeViewId: activeExists ? activeViewId : null, views };
}

export function parseProjectColumnPreferences(
  value: unknown
): ProjectColumnPreferences | undefined {
  const result = COLUMN_PREFERENCES_SCHEMA.safeParse(value);
  return result.success ? (result.data as ProjectColumnPreferences) : undefined;
}
