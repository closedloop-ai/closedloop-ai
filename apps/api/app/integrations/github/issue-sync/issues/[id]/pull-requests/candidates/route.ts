import type { GitHubIssuePullRequestCandidates } from "@repo/api/src/types/github-issue-sync";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubIssuePullRequestCandidates } from "../../../../issue-pull-request-candidates";

export const GET = withAnyAuth<GitHubIssuePullRequestCandidates>(
  async ({ user }, request, params) => {
    try {
      const { id } = await params;
      if (!isUuid(id)) {
        return notFoundResponse("GitHub issue");
      }
      const cursor = request.nextUrl.searchParams.get("cursor");
      if (cursor && !z.uuid().safeParse(cursor).success) {
        return badRequestResponse("Invalid pull request cursor");
      }
      const result = await githubIssuePullRequestCandidates.read(
        user.organizationId,
        id,
        cursor ?? undefined
      );
      return result
        ? successResponse(result)
        : notFoundResponse("GitHub issue");
    } catch (error) {
      return errorResponse("Unable to read pull request choices", error);
    }
  }
);
