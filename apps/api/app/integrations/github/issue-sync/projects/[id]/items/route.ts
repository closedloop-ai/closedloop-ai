import type { GitHubProjectSourceItemsPage } from "@repo/api/src/types/github-project-source-items";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubProjectSourceItemsService } from "../../../project-source-items-service";
export const GET = withAnyAuth<
  GitHubProjectSourceItemsPage,
  "/integrations/github/issue-sync/projects/[id]/items"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub Project");
    }
    const page = await githubProjectSourceItemsService.read(
      user.organizationId,
      id,
      new URL(request.url).searchParams.get("afterItemId") ?? undefined
    );
    return page ? successResponse(page) : notFoundResponse("GitHub Project");
  } catch (error) {
    return errorResponse("Unable to read GitHub Project items", error);
  }
});
