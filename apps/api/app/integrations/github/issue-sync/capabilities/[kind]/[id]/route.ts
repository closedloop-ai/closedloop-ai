import {
  type GitHubSyncCapabilities,
  GitHubSyncSubjectKind,
} from "@repo/api/src/types/github-issue-sync";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubSyncCapabilityService } from "../../../capability-service";

export const GET = withAnyAuth<
  GitHubSyncCapabilities,
  "/integrations/github/issue-sync/capabilities/[kind]/[id]"
>(async ({ user }, _request, params) => {
  try {
    const { kind, id } = await params;
    if (
      (kind !== GitHubSyncSubjectKind.Issue &&
        kind !== GitHubSyncSubjectKind.Project) ||
      !isUuid(id)
    ) {
      return notFoundResponse("GitHub source");
    }
    const result = await githubSyncCapabilityService.read(
      user.organizationId,
      user.id,
      kind,
      id
    );
    return result ? successResponse(result) : notFoundResponse("GitHub source");
  } catch (error) {
    return errorResponse("Unable to read GitHub capabilities", error);
  }
});
