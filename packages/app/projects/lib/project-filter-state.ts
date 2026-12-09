import {
  type FacetFilterParamMap,
  parseFacetFilterParams,
  writeFacetFilterParams,
} from "@repo/app/shared/lib/facet-filter-params";
import { reviveDates } from "@repo/app/shared/lib/revive-dates";
import {
  TableDateFilterField,
  TableDatePreset,
} from "@repo/design-system/components/ui/filter-popover";
import { PRIORITY_VALUES_HIGHEST_FIRST } from "@repo/design-system/lib/priority-order";
import { z } from "zod";
import { facetListField } from "../../shared/remembered-view/facet-list-field";
import {
  type ProjectSummaryRow,
  projectOwnerKeys,
} from "./project-summary-row";
import {
  INITIAL_PROJECT_FILTERS,
  NO_PRIORITY_GROUP_KEY,
  type ProjectPriorityFilterValue,
  ProjectProgressFilter,
  type ProjectSummaryFilters,
} from "./project-summary-view";

export const ProjectFilterRouteParam = {
  Owners: "owners",
  Priorities: "priorities",
  Progress: "progress",
  Updated: "updated",
} as const;

export type ProjectFilterRouteParam =
  (typeof ProjectFilterRouteParam)[keyof typeof ProjectFilterRouteParam];

export function parseProjectFilterParams(
  params: Pick<URLSearchParams, "getAll">
): ProjectSummaryFilters | null {
  const owned = Object.values(ProjectFilterRouteParam);
  if (!owned.some((key) => params.getAll(key).length > 0)) {
    return null;
  }
  const facets = parseFacetFilterParams(
    params,
    EMPTY_FACETS,
    PROJECT_FACET_PARAMS
  );
  const preset = params.getAll(ProjectFilterRouteParam.Updated).find(isPreset);
  return {
    ...INITIAL_PROJECT_FILTERS,
    assigneeIds: facets.assigneeIds,
    date: preset ? { field: TableDateFilterField.UpdatedAt, preset } : null,
    priorities: facets.priorities.filter(isPriority),
    statuses: facets.statuses.filter(isProgress),
  };
}

export function writeProjectFilterParams(
  params: URLSearchParams,
  filters: ProjectSummaryFilters
): void {
  writeFacetFilterParams(
    params,
    {
      assigneeIds: filters.assigneeIds,
      priorities: filters.priorities,
      statuses: filters.statuses,
    },
    PROJECT_FACET_PARAMS
  );
  if (filters.date) {
    params.set(ProjectFilterRouteParam.Updated, filters.date.preset);
  } else {
    params.delete(ProjectFilterRouteParam.Updated);
  }
}

export function pruneProjectFilters(
  filters: ProjectSummaryFilters,
  rows: readonly ProjectSummaryRow[]
): ProjectSummaryFilters {
  if (filters.assigneeIds.length === 0) {
    return filters;
  }
  const owners = new Set(projectOwnerKeys(rows));
  const assigneeIds = filters.assigneeIds.filter((id) => owners.has(id));
  return assigneeIds.length === filters.assigneeIds.length
    ? filters
    : { ...filters, assigneeIds };
}

type ProjectFacetFilters = {
  assigneeIds: string[];
  priorities: string[];
  statuses: string[];
};

const EMPTY_FACETS: ProjectFacetFilters = {
  assigneeIds: [],
  priorities: [],
  statuses: [],
};

const PROJECT_FACET_PARAMS: FacetFilterParamMap<ProjectFacetFilters> = {
  assigneeIds: ProjectFilterRouteParam.Owners,
  priorities: ProjectFilterRouteParam.Priorities,
  statuses: ProjectFilterRouteParam.Progress,
};

const PRIORITY_FILTER_VALUES = new Set<string>([
  ...PRIORITY_VALUES_HIGHEST_FIRST,
  NO_PRIORITY_GROUP_KEY,
]);
const PROGRESS_FILTER_VALUES = new Set<string>(
  Object.values(ProjectProgressFilter)
);
const DATE_PRESETS = new Set<string>(Object.values(TableDatePreset));
const DATE_FIELDS = new Set<string>(Object.values(TableDateFilterField));

function isPriority(value: unknown): value is ProjectPriorityFilterValue {
  return typeof value === "string" && PRIORITY_FILTER_VALUES.has(value);
}

function isProgress(value: unknown): value is ProjectProgressFilter {
  return typeof value === "string" && PROGRESS_FILTER_VALUES.has(value);
}

function isPreset(value: unknown): value is TableDatePreset {
  return typeof value === "string" && DATE_PRESETS.has(value);
}

function isDateField(value: unknown): value is TableDateFilterField {
  return typeof value === "string" && DATE_FIELDS.has(value);
}

function storedDate(
  date: z.infer<typeof storedDateSchema>
): ProjectSummaryFilters["date"] {
  if (!(date && isDateField(date.field) && isPreset(date.preset))) {
    return null;
  }
  const revived = reviveDates(
    { endDate: date.endDate, startDate: date.startDate },
    ["endDate", "startDate"]
  );
  return {
    field: date.field,
    preset: date.preset,
    ...(revived.startDate instanceof Date
      ? { startDate: revived.startDate }
      : {}),
    ...(revived.endDate instanceof Date ? { endDate: revived.endDate } : {}),
  };
}

const storedDateSchema = z
  .object({
    endDate: z.union([z.iso.datetime(), z.date()]).optional(),
    field: z.string(),
    preset: z.string(),
    startDate: z.union([z.iso.datetime(), z.date()]).optional(),
  })
  .nullable()
  .catch(null);

export const PROJECT_FILTERS_FIELD = facetListField<ProjectSummaryFilters>({
  closed: {
    priorities: PRIORITY_FILTER_VALUES,
    statuses: PROGRESS_FILTER_VALUES,
  },
  default: INITIAL_PROJECT_FILTERS,
  facets: ["assigneeIds", "priorities", "statuses"],
  isActive: (filters) =>
    filters.date !== null ||
    filters.assigneeIds.length > 0 ||
    filters.priorities.length > 0 ||
    filters.statuses.length > 0,
  rosters: ["assigneeIds"],
  scalars: (read, into) => {
    into.date = storedDate(storedDateSchema.parse(read("date")));
  },
});
