import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import type { BranchListStatusOrderingResponse } from "@repo/api/src/types/branch-list-contract";
import type { BranchListOptions } from "./branches-data-source";

type BranchesStatusOrderingClient = {
  get<T>(path: string, options?: RequestInit): Promise<T>;
};

export async function readBranchListStatusOrdering(
  api: BranchesStatusOrderingClient
): Promise<BranchListStatusOrderingResponse | null> {
  try {
    return parseBranchListStatusOrdering(
      await api.get<unknown>("/branches/list-status-ordering")
    );
  } catch {
    return null;
  }
}

export function analyticsFilters(
  filters: BranchListOptions
): BranchQueryFilters {
  const {
    forceRefresh: _forceRefresh,
    limit: _limit,
    offset: _offset,
    ...analytics
  } = filters;
  return analytics;
}

function parseBranchListStatusOrdering(
  response: unknown
): BranchListStatusOrderingResponse | null {
  if (!response || typeof response !== "object") {
    return null;
  }
  const statusOrdering = (response as { statusOrdering?: unknown })
    .statusOrdering;
  return typeof statusOrdering === "string" && statusOrdering.length > 0
    ? { statusOrdering }
    : {};
}
