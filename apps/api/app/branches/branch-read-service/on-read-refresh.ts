import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  projectCloudOwnedBranchAssociatedPullRequests,
  resolveCloudBranchAssociatedPullRequest,
} from "../branch-associated-pull-request-projection";
import type { BranchPenseroAttributedPoints } from "../branch-pensero-numerator";
import type { RefreshActor } from "../branch-refresh-support";
import { refreshTier2BranchPullRequestOnRead } from "../tier2-targeted-branch-refresh";
import { findBranchArtifact } from "./persisted-row-read";

export type BranchDetailReadOptions = {
  penseroPoints?:
    | BranchPenseroAttributedPoints
    | null
    | Promise<BranchPenseroAttributedPoints | null>;
  onPullRequestRefreshDue?: () => void;
};

export type BranchDetailPullRequestRefreshInput = {
  actor: RefreshActor;
  branchId: string;
  organizationId: string;
  requestedPullRequest?: BranchSelectedPullRequestIdentity;
};

export async function refreshBranchDetailPullRequest(
  input: BranchDetailPullRequestRefreshInput
): Promise<void> {
  try {
    await withDb(async (db) => {
      const row = await findBranchArtifact(
        db,
        input.organizationId,
        input.branchId
      );
      if (!row) {
        return;
      }
      const resolved = resolveCloudBranchAssociatedPullRequest(
        row,
        projectCloudOwnedBranchAssociatedPullRequests(row),
        input.requestedPullRequest
      );
      if (!resolved) {
        return;
      }
      await refreshTier2BranchPullRequestOnRead(
        input.organizationId,
        input.branchId,
        row,
        {
          actor: input.actor,
          promoteCurrent: !input.requestedPullRequest,
          pullRequestDetail: resolved.selected?.source,
        }
      );
    });
  } catch (error) {
    log.warn("branch_detail_tier2_on_read_refresh_failed", {
      organizationId: input.organizationId,
      branchId: input.branchId,
      error: parseError(error),
    });
  }
}
