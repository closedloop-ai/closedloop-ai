import {
  BRANCH_LOC_MAX_PARAM,
  BRANCH_LOC_MIN_PARAM,
  BRANCH_SESSION_PRESENCE_PARAM,
  BranchSessionPresence,
} from "@repo/api/src/types/branch";
import {
  type FacetFilterParamMap,
  parseFacetFilterParams,
  writeFacetFilterParams,
} from "../../shared/lib/facet-filter-params";
import {
  type BranchFilters,
  clampBranchLocRange,
  DEFAULT_BRANCH_FILTERS,
} from "./branch-row";

export const BRANCH_PAGE_PARAM = "page";
export const BRANCH_PAGE_SIZE_PARAM = "pageSize";

type BranchFacetFilters = Pick<
  BranchFilters,
  | "names"
  | "statuses"
  | "owners"
  | "repos"
  | "pullRequests"
  | "lastActiveRanges"
  | "tags"
  | "priorities"
  | "sessionPresence"
>;

export const BRANCH_FILTER_PARAMS = {
  names: "branch",
  statuses: "status",
  owners: "owner",
  repos: "repo",
  pullRequests: "pullRequest",
  lastActiveRanges: "lastActive",
  tags: "tag",
  priorities: "priority",
  sessionPresence: BRANCH_SESSION_PRESENCE_PARAM,
} as const satisfies FacetFilterParamMap<BranchFacetFilters>;

export const BRANCH_FILTER_URL_PARAMS: readonly string[] = [
  ...Object.values(BRANCH_FILTER_PARAMS),
  BRANCH_LOC_MIN_PARAM,
  BRANCH_LOC_MAX_PARAM,
];

const FACET_DEFAULTS: BranchFacetFilters = {
  names: [],
  statuses: [],
  owners: [],
  repos: [],
  pullRequests: [],
  lastActiveRanges: [],
  tags: [],
  priorities: [],
  sessionPresence: [],
};

export function parseBranchFilterParams(
  params: Pick<URLSearchParams, "getAll">
): BranchFilters {
  const facets = parseFacetFilterParams(
    params,
    FACET_DEFAULTS,
    BRANCH_FILTER_PARAMS
  );
  const { min, max } = clampBranchLocRange({
    min: parseNumberParam(params, BRANCH_LOC_MIN_PARAM),
    max: parseNumberParam(params, BRANCH_LOC_MAX_PARAM),
  });
  const sessionPresence = facets.sessionPresence.filter(
    isBranchSessionPresence
  );
  if (
    facets === FACET_DEFAULTS &&
    sessionPresence.length === 0 &&
    min === undefined &&
    max === undefined
  ) {
    return DEFAULT_BRANCH_FILTERS;
  }
  return {
    ...facets,
    sessionPresence,
    locMin: min,
    locMax: max,
  };
}

export function normalizeBranchFiltersForMode(
  filters: BranchFilters,
  approved: boolean
): BranchFilters {
  if (approved) {
    return {
      ...filters,
      sessionPresence: [],
    };
  }
  return {
    ...filters,
    names: [],
    owners: filters.owners.filter((owner) => !owner.includes(":")),
    repos: filters.repos.filter((repo) => !repo.includes("/")),
    pullRequests: [],
    lastActiveRanges: [],
    tags: [],
    priorities: [],
  };
}

function isBranchSessionPresence(
  value: string
): value is BranchSessionPresence {
  return (
    value === BranchSessionPresence.Has || value === BranchSessionPresence.None
  );
}

export function writeBranchFilterParams(
  params: URLSearchParams,
  filters: BranchFilters
): void {
  const facetFilters: BranchFacetFilters = {
    names: filters.names,
    statuses: filters.statuses,
    owners: filters.owners,
    repos: filters.repos,
    pullRequests: filters.pullRequests,
    lastActiveRanges: filters.lastActiveRanges,
    tags: filters.tags,
    priorities: filters.priorities,
    sessionPresence: filters.sessionPresence,
  };
  writeFacetFilterParams(params, facetFilters, BRANCH_FILTER_PARAMS);
  writeNumberParam(params, BRANCH_LOC_MIN_PARAM, filters.locMin);
  writeNumberParam(params, BRANCH_LOC_MAX_PARAM, filters.locMax);
}

export function parseBranchPageParam(
  params: Pick<URLSearchParams, "getAll">
): number {
  const raw = params.getAll(BRANCH_PAGE_PARAM).at(0);
  const page = raw ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(page) && page > 0 ? page - 1 : 0;
}

export const BRANCH_PAGE_SIZE = 25;

export function parseBranchPageSizeParam(
  params: Pick<URLSearchParams, "getAll">,
  allowedPageSizes: readonly number[],
  fallbackPageSize: number
): number {
  const raw = params.getAll(BRANCH_PAGE_SIZE_PARAM).at(0);
  const pageSize = raw ? Number(raw) : Number.NaN;
  return Number.isSafeInteger(pageSize) && allowedPageSizes.includes(pageSize)
    ? pageSize
    : fallbackPageSize;
}

export function writeBranchPageParam(
  params: URLSearchParams,
  pageIndex: number
): void {
  params.delete(BRANCH_PAGE_PARAM);
  if (pageIndex > 0) {
    params.set(BRANCH_PAGE_PARAM, String(pageIndex + 1));
  }
}

export function writeBranchPageSizeParam(
  params: URLSearchParams,
  pageSize: number,
  defaultPageSize: number
): void {
  params.delete(BRANCH_PAGE_SIZE_PARAM);
  if (pageSize !== defaultPageSize) {
    params.set(BRANCH_PAGE_SIZE_PARAM, String(pageSize));
  }
}

function parseNumberParam(
  params: Pick<URLSearchParams, "getAll">,
  name: string
): number | undefined {
  const raw = params.getAll(name).at(0);
  if (raw === undefined || raw.trim() === "") {
    return;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function writeNumberParam(
  params: URLSearchParams,
  name: string,
  value: number | undefined
): void {
  params.delete(name);
  if (value !== undefined) {
    params.set(name, String(value));
  }
}

export function withoutUnsupportedBranchTagFilter(
  filters: BranchFilters,
  tagsSupported: boolean
): BranchFilters {
  if (tagsSupported || filters.tags.length === 0) {
    return filters;
  }
  return { ...filters, tags: [] };
}
