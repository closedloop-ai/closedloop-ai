import {
  type GitHubIssueMetadataOptionsPage,
  gitHubIssueMetadataOptionsPageSchema,
} from "@repo/api/src/types/github-issue-metadata";
import { GitHubIssueMetadataOptionsLane } from "@repo/api/src/types/github-issue-sync";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { githubIssueMetadataService } from "../../../../issue-metadata-service";

const querySchema = z.object({
  lane: z.enum(GitHubIssueMetadataOptionsLane),
  page: z.coerce.number().int().positive().safe().default(1),
});
export const GET = withAnyAuth<
  GitHubIssueMetadataOptionsPage,
  "/integrations/github/issue-sync/issues/[id]/metadata/options"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;
    if (!isUuid(id)) {
      return notFoundResponse("GitHub issue");
    }
    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams)
    );
    if (!parsed.success) {
      return badRequestResponse("Invalid metadata options page");
    }
    const result = await githubIssueMetadataService.readOptions(
      user.organizationId,
      user.id,
      id,
      parsed.data.lane,
      parsed.data.page
    );
    if (!result.ok) {
      return forbiddenResponse();
    }
    const provider = result.value;
    const value =
      provider.status === GitHubProviderResultStatus.Success
        ? {
            available: true,
            items: provider.value.nodes,
            ...(provider.value.nextPage
              ? { nextPage: provider.value.nextPage }
              : {}),
          }
        : { available: false, items: [], reason: provider.status };
    return successResponse(gitHubIssueMetadataOptionsPageSchema.parse(value));
  } catch (error) {
    return errorResponse("Unable to read GitHub issue metadata options", error);
  }
});
