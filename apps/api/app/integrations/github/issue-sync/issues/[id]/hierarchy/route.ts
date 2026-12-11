import type { GitHubIssueHierarchy } from "@repo/api/src/types/github-issue-sync";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueHierarchyService } from "../../../issue-hierarchy-service";
export const GET = withAnyAuth<
  GitHubIssueHierarchy,
  "/integrations/github/issue-sync/issues/[id]/hierarchy"
>(async ({ user }, _request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub issue");
    }
    const value = await githubIssueHierarchyService.read(
      user.organizationId,
      id
    );
    return value ? successResponse(value) : notFoundResponse("GitHub issue");
  } catch (error) {
    return errorResponse("Unable to read GitHub issue hierarchy", error);
  }
});
