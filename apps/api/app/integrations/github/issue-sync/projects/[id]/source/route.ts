import type { GitHubProjectSourcePage } from "@repo/api/src/types/github-project-source";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubProjectSourceService } from "../../../project-source-service";

export const GET = withAnyAuth<
  GitHubProjectSourcePage,
  "/integrations/github/issue-sync/projects/[id]/source"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub Project");
    }
    const afterFieldId =
      new URL(request.url).searchParams.get("afterFieldId") ?? undefined;
    const page = await githubProjectSourceService.read(
      user.organizationId,
      id,
      afterFieldId
    );
    return page ? successResponse(page) : notFoundResponse("GitHub Project");
  } catch (error) {
    return errorResponse("Unable to read GitHub Project source", error);
  }
});
