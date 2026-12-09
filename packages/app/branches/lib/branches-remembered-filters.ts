import { PRIORITY_FILTER_VALUES } from "@repo/api/src/types/priority-filter";
import { facetListField } from "../../shared/remembered-view/facet-list-field";
import {
  type BranchFilters,
  BranchLastActiveRange,
  BranchPullRequestPresence,
  BranchRowStatus,
  clampBranchLocRange,
  DEFAULT_BRANCH_FILTERS,
} from "./branch-row";

type BranchFilterListKey = Exclude<keyof BranchFilters, "locMin" | "locMax">;

const REMEMBERED_FACETS: Readonly<Record<BranchFilterListKey, boolean>> = {
  lastActiveRanges: true,
  names: true,
  owners: true,
  priorities: true,
  pullRequests: true,
  repos: true,
  sessionPresence: false,
  statuses: true,
  tags: true,
};

export const BRANCH_FILTER_LIST_KEYS = Object.keys(
  REMEMBERED_FACETS
) as readonly BranchFilterListKey[];

const FACET_KEYS = BRANCH_FILTER_LIST_KEYS.filter(
  (key) => REMEMBERED_FACETS[key]
);

export const BRANCHES_FILTERS_FIELD = facetListField<BranchFilters>({
  closed: {
    lastActiveRanges: new Set(Object.values(BranchLastActiveRange)),
    priorities: new Set(PRIORITY_FILTER_VALUES),
    pullRequests: new Set(Object.values(BranchPullRequestPresence)),
    statuses: new Set(Object.values(BranchRowStatus)),
  },
  default: DEFAULT_BRANCH_FILTERS,
  facets: FACET_KEYS,
  isActive: (filters) =>
    FACET_KEYS.some((key) => filters[key].length > 0) ||
    filters.locMin !== undefined ||
    filters.locMax !== undefined,
  rosters: ["tags"],
  scalars: (read, parsed) => {
    const { min, max } = clampBranchLocRange({
      max: finiteNumber(read("locMax")),
      min: finiteNumber(read("locMin")),
    });
    if (min !== undefined) {
      parsed.locMin = min;
    }
    if (max !== undefined) {
      parsed.locMax = max;
    }
  },
});

function finiteNumber(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}
