import type { BranchListSnapshot } from "../database/branch-list-snapshot-read.js";
import type { BranchReadFacadeMethods } from "../database/branch-read-facades.js";
import {
  readBranchTokenAggregateRows,
  readLocalBranchCommitRows,
  type readLocalBranchLinkRows,
  readLocalBranchPrRows,
} from "../database/branch-reads.js";
import { readBranchCanonicalActivityRowsForScope } from "./branch-empty-scope-reads.js";

type BranchListInputSource = {
  prisma: Parameters<typeof readLocalBranchLinkRows>[0];
} & Pick<BranchReadFacadeMethods, "readBranchCanonicalActivityRows">;

type BranchSnapshotKey = { repoFullName: string | null; branchName: string };

export async function readBranchListInputs({
  source,
  branchKeys,
  denominatorKeys,
  initialRawLinkRows,
  facetsOnly,
}: {
  source: BranchListInputSource;
  branchKeys: BranchSnapshotKey[];
  denominatorKeys: BranchSnapshotKey[];
  initialRawLinkRows: Awaited<ReturnType<typeof readLocalBranchLinkRows>>;
  facetsOnly?: boolean;
}): Promise<BranchListSnapshot> {
  const [prRows, commitRows, tokenRows, activityRows] = await Promise.all([
    readLocalBranchPrRows(source.prisma),
    readLocalBranchCommitRows(source.prisma),
    facetsOnly
      ? []
      : readBranchTokenAggregateRows(
          source.prisma,
          branchKeys,
          denominatorKeys
        ),
    readBranchCanonicalActivityRowsForScope(source, { branchKeys }),
  ]);
  return {
    linkRows: initialRawLinkRows,
    prRows,
    commitRows,
    tokenRows,
    activityRows,
    sessionBranchCountEntries: [],
  };
}
