import type { GitHubProjectIssueCandidatesPage } from "@repo/api/src/types/github-project-source-items";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueCandidatesService } from "../../../issue-candidates-service";
export const GET = withAnyAuth<
  GitHubProjectIssueCandidatesPage,
  "/integrations/github/issue-sync/issues/[id]/candidates"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub issue");
    }
    const query = new URL(request.url).searchParams;
    const after = query.get("after") ?? undefined;
    if (after && !isUuid(after)) {
      return badRequestResponse("Invalid issue cursor");
    }
    const page = await githubIssueCandidatesService.read(
      user.organizationId,
      id,
      (query.get("search") ?? "").trim(),
      after
    );
    return page ? successResponse(page) : notFoundResponse("GitHub issue");
  } catch (error) {
    return errorResponse("Unable to read GitHub issue candidates", error);
  }
});
