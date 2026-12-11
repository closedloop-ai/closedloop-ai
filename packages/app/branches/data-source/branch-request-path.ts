import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import { buildBranchListQueryUrlParams } from "@repo/api/src/types/list-query-client-requests";
import { buildSearchParams } from "../../shared/lib/format-utils";

type BranchRequestFilters = BranchQueryFilters & { forceRefresh?: boolean };

const BRANCH_LIST_PATH = "/branches";

export function withQuery(path: string, filters: BranchRequestFilters): string {
  const { forceRefresh: _forceRefresh, ...queryFilters } = filters;
  const qs = buildSearchParams(queryFilters).toString();
  return qs ? `${path}?${qs}` : path;
}

export function branchListPath(
  filters: BranchRequestFilters,
  canonicalListQuery: boolean | undefined
): string {
  const { forceRefresh: _forceRefresh, ...queryFilters } = filters;
  const params =
    canonicalListQuery === false
      ? null
      : buildBranchListQueryUrlParams(queryFilters);
  if (params === null) {
    return withQuery(BRANCH_LIST_PATH, queryFilters);
  }
  const qs = buildSearchParams(params).toString();
  return qs ? `${BRANCH_LIST_PATH}?${qs}` : BRANCH_LIST_PATH;
}
