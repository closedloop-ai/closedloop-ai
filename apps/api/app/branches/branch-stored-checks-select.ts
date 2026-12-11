import type { Prisma } from "@repo/database";

export const BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT = 200;

export const branchStoredChecksDetailSelect = {
  checksDetailTruncated: true,
  checksDetailProviderState: true,
  checksDetailUnavailableReason: true,
  checksDetailUpdatedAt: true,
  statusChecks: {
    select: {
      providerKey: true,
      headSha: true,
      kind: true,
      name: true,
      status: true,
      conclusion: true,
      targetUrl: true,
      position: true,
    },
    orderBy: [{ position: "asc" }, { providerKey: "asc" }],
    take: BRANCH_SELECTED_PULL_REQUEST_CHECK_ROW_LIMIT + 1,
  },
} as const satisfies Prisma.BranchDetailSelect;
