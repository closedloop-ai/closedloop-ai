import type { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { normalizeBranchActivityScopes } from "./branch-activity-identity.js";
import { queryBranchActivityRows } from "./branch-activity-query.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type BranchCanonicalActivityKey = {
  repoFullName: string | null;
  branchName: string;
};

export type BranchCanonicalActivityReadRequest = {
  branchKeys: readonly BranchCanonicalActivityKey[];
};

export type BranchCanonicalActivityRow = BranchCanonicalActivityKey & {
  sourceEventId: string;
  occurredAt: string | null;
  completeness: BranchActivityEvidenceCompleteness;
};

export type BranchCanonicalActivityReadMethods = {
  readBranchCanonicalActivityRows(
    request: BranchCanonicalActivityReadRequest
  ): Promise<BranchCanonicalActivityRow[]>;
};

export function createBranchCanonicalActivityReadMethods(
  prisma: DesktopPrisma
): BranchCanonicalActivityReadMethods {
  return {
    readBranchCanonicalActivityRows: async ({ branchKeys }) => {
      const scopes = normalizeBranchActivityScopes(branchKeys);
      if (scopes.length === 0) {
        return [];
      }
      return await queryBranchActivityRows(prisma, scopes);
    },
  };
}
