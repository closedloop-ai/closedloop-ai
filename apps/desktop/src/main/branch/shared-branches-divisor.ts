import type { BranchRow } from "@repo/api/src/types/branch";
import { readSessionBranchCounts } from "../database/branch-reads";

export function readGlobalBranchCountsForItems(
  prisma: Parameters<typeof readSessionBranchCounts>[0],
  items: readonly BranchRow[],
  denominatorKeys?: ReadonlyArray<{
    repoFullName: string | null;
    branchName: string;
  }>
): Promise<Map<string, number>> {
  const sessionIds = new Set<string>();
  for (const item of items) {
    for (const sessionId of item.sessionIds) {
      sessionIds.add(sessionId);
    }
  }
  return readSessionBranchCounts(prisma, [...sessionIds], denominatorKeys);
}
