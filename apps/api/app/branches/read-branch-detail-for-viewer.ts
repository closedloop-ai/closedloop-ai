import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import { waitUntil } from "@vercel/functions";
import type { AuthContext } from "@/lib/auth/with-auth";
import { readBranchPenseroNumerator } from "./branch-pensero-numerator";
import { branchReadService } from "./branch-read-service";
import { branchTagPermissionsForAuth } from "./branch-tag-projection";

export async function readBranchDetailForViewer(
  authContext: AuthContext,
  id: string,
  requestedPullRequest?: BranchSelectedPullRequestIdentity
) {
  const { authMethod, clerkUserId, user } = authContext;
  const tagPermissions = branchTagPermissionsForAuth(authContext);
  const penseroPoints = readBranchPenseroNumerator(
    { userId: user.id, clerkUserId },
    user.organizationId,
    id
  );
  let refreshDue = false;
  const [detail] = await Promise.all([
    branchReadService.getBranchDetail(
      user.organizationId,
      id,
      tagPermissions,
      requestedPullRequest,
      {
        penseroPoints,
        onPullRequestRefreshDue: () => {
          refreshDue = true;
        },
      }
    ),
    penseroPoints,
  ]);
  if (refreshDue) {
    waitUntil(
      branchReadService.refreshBranchDetailPullRequest({
        actor: { userId: user.id, authMethod, tagPermissions },
        branchId: id,
        organizationId: user.organizationId,
        ...(requestedPullRequest ? { requestedPullRequest } : {}),
      })
    );
  }
  return detail;
}
