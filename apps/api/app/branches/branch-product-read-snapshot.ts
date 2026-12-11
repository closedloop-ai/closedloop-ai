import "server-only";

import { Prisma, withDb } from "@repo/database";

export function withBranchProductReadSnapshot<Result>(
  _organizationId: string,
  read: (db: BranchProductReadSnapshotClient) => Promise<Result>,
  workload: BranchProductReadWorkload = BranchProductReadWorkload.Bounded
): Promise<Result> {
  const budget = branchProductReadBudgetByWorkload[workload];
  return withDb.tx(read, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    maxWait: budget.maxWait,
    timeout: budget.timeout,
  });
}

type BranchProductReadSnapshotClient = Parameters<
  Parameters<typeof withDb.tx>[0]
>[0];

export const BranchProductReadWorkload = {
  Bounded: "bounded",
  FullCorpus: "full_corpus",
} as const;

export type BranchProductReadWorkload =
  (typeof BranchProductReadWorkload)[keyof typeof BranchProductReadWorkload];

export const BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS = 2000;
export const BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS = 45_000;
export const BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS = 90_000;

const branchProductReadBudgetByWorkload = {
  [BranchProductReadWorkload.Bounded]: {
    maxWait: BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS,
    timeout: BRANCH_PRODUCT_READ_SNAPSHOT_BOUNDED_TIMEOUT_MS,
  },
  [BranchProductReadWorkload.FullCorpus]: {
    maxWait: BRANCH_PRODUCT_READ_SNAPSHOT_MAX_WAIT_MS,
    timeout: BRANCH_PRODUCT_READ_SNAPSHOT_FULL_CORPUS_TIMEOUT_MS,
  },
} satisfies Record<
  BranchProductReadWorkload,
  { maxWait: number; timeout: number }
>;
