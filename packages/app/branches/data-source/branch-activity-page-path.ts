export type BranchActivityPageRequest = {
  branchId: string;
  cursor?: string;
  limit: number;
};

export function branchActivityPagePath(
  request: BranchActivityPageRequest
): string {
  const params = new URLSearchParams({ limit: String(request.limit) });
  if (request.cursor) {
    params.set("cursor", request.cursor);
  }
  return `/branches/${encodeURIComponent(request.branchId)}/activity?${params.toString()}`;
}
