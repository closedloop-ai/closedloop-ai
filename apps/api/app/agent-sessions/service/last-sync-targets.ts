import type { Prisma } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import { buildLastSyncTargetWhere } from "./query-builder";
import type { SessionUsageInput } from "./records";

export const LAST_SYNC_TARGET_PAGE_SIZE = 20;

export function buildLastSyncTargetsQuery(input: SessionUsageInput) {
  return {
    where: buildLastSyncTargetWhere(input, input.filters),
    select: {
      id: true,
      machineName: true,
      isOnline: true,
      lastSeenAt: true,
      lastAgentSessionSyncAt: true,
      lastAgentSessionSyncAttemptAt: true,
      user: {
        select: basicUserSelect.select,
      },
    },
    orderBy: [
      { lastAgentSessionSyncAttemptAt: { sort: "desc", nulls: "last" } },
      { lastAgentSessionSyncAt: { sort: "desc", nulls: "last" } },
      { isOnline: "desc" },
      { lastSeenAt: "desc" },
      { id: "asc" },
    ],
    take: LAST_SYNC_TARGET_PAGE_SIZE,
  } satisfies Prisma.ComputeTargetFindManyArgs;
}
