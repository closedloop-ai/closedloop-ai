import type { BranchListResponse } from "@repo/api/src/types/branch";
import type {
  BranchesDataSource,
  BranchQueryFilters,
} from "../data-source/branches-data-source";

/**
 * The offset producer can repair an out-of-range request onto an earlier page.
 * Retain that page for protocol metadata, but never append its rows to the walk.
 */
export function branchContinuationPages(
  pages: readonly BranchListResponse[]
): BranchListResponse[] {
  let lastOffset = -1;
  return pages.filter(({ pageInfo }) => {
    if (!pageInfo) {
      return true;
    }
    if (pageInfo.offset <= lastOffset) {
      return false;
    }
    lastOffset = pageInfo.offset;
    return true;
  });
}

/** Keep an incomplete cursor response on the shared append retry path. */
export async function readBranchOffsetPage(
  source: BranchesDataSource,
  filters: BranchQueryFilters
): Promise<BranchListResponse> {
  const response = await source.list(filters);
  const page = response.pageInfo;
  if (
    filters.offsetCursor !== undefined &&
    (!page?.continuation ||
      (page.offset === page.requestedOffset &&
        branchPageHasUnservedRows(response) &&
        !page.continuation.nextCursor))
  ) {
    throw new Error("Branches offset continuation returned an incomplete page");
  }
  return response;
}

/** Older producers may omit hasMore; the bounded page still states its extent. */
export function branchPageHasUnservedRows({
  items,
  pageInfo,
  total,
}: {
  items: readonly unknown[];
  pageInfo?: { offset: number };
  total: number;
}): boolean {
  return pageInfo !== undefined && pageInfo.offset + items.length < total;
}
