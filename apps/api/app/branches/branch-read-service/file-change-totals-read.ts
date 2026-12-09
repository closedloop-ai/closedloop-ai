import type { PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";

export type BranchFileChangeTotals = {
  additions: number | null;
  deletions: number | null;
  fileCount: number;
  headSha: string | null;
};

type BranchFileChangeTotalsClient = Pick<PrismaClient, "branchFileChange">;

export const BRANCH_FILE_CHANGE_TOTALS_ID_CHUNK_SIZE = 2000;

export const EMPTY_BRANCH_FILE_CHANGE_TOTALS: BranchFileChangeTotals =
  Object.freeze({
    additions: null,
    deletions: null,
    fileCount: 0,
    headSha: null,
  });

export async function getBranchFileChangeTotals(
  db: BranchFileChangeTotalsClient,
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, BranchFileChangeTotals>> {
  if (branchIds.length === 0) {
    return new Map();
  }
  const chunks = await Promise.all(
    chunksOf(branchIds, BRANCH_FILE_CHANGE_TOTALS_ID_CHUNK_SIZE).map((ids) =>
      db.branchFileChange.groupBy({
        by: ["branchArtifactId", "headSha"],
        where: {
          branchArtifactId: { in: ids },
          branch: { artifact: { organizationId } },
        },
        _sum: { additions: true, deletions: true },
        _count: { _all: true, additions: true, deletions: true },
      })
    )
  );
  return foldGroups(chunks.flat());
}

type BranchFileChangeGroup = {
  branchArtifactId: string;
  headSha: string;
  _sum: { additions: number | null; deletions: number | null };
  _count: { _all: number; additions: number; deletions: number };
};

function foldGroups(
  groups: readonly BranchFileChangeGroup[]
): Map<string, BranchFileChangeTotals> {
  const totals = new Map<string, BranchFileChangeTotals>();
  for (const group of groups) {
    totals.set(
      group.branchArtifactId,
      totals.has(group.branchArtifactId)
        ? EMPTY_BRANCH_FILE_CHANGE_TOTALS
        : totalsFromGroup(group)
    );
  }
  return totals;
}

function totalsFromGroup(group: BranchFileChangeGroup): BranchFileChangeTotals {
  return {
    additions: sumWhenComplete(
      group._sum.additions,
      group._count.additions,
      group._count._all
    ),
    deletions: sumWhenComplete(
      group._sum.deletions,
      group._count.deletions,
      group._count._all
    ),
    fileCount: group._count._all,
    headSha: group.headSha,
  };
}

function sumWhenComplete(
  sum: number | null,
  nonNullCount: number,
  rowCount: number
): number | null {
  if (rowCount === 0 || nonNullCount !== rowCount) {
    return null;
  }
  return sum ?? 0;
}
