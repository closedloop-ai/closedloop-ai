import {
  type GitHubSyncConflict,
  GitHubSyncSubjectKind,
  gitHubSyncConflictResolutionSchema,
} from "@repo/api/src/types/github-issue-sync";
import { waitUntil } from "@vercel/functions";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { githubSyncConflictService } from "../../../conflict-service";
import { githubIssueSyncWorker } from "../../../worker";

export const GET = withAnyAuth<
  GitHubSyncConflict,
  "/integrations/github/issue-sync/conflicts/[kind]/[id]"
>(async ({ user }, _request, params) => {
  try {
    const { kind, id } = await params;
    if (
      !isUuid(id) ||
      (kind !== GitHubSyncSubjectKind.Issue &&
        kind !== GitHubSyncSubjectKind.Project)
    ) {
      return notFoundResponse("Sync conflict");
    }
    const result = await githubSyncConflictService.read(
      user.organizationId,
      kind,
      id
    );
    return result ? successResponse(result) : notFoundResponse("Sync conflict");
  } catch (error) {
    return errorResponse("Unable to read sync conflict", error);
  }
});

export const POST = withAnyAuth<
  boolean,
  "/integrations/github/issue-sync/conflicts/[kind]/[id]"
>(async ({ user }, request, params) => {
  try {
    const { kind, id } = await params;
    if (
      !isUuid(id) ||
      (kind !== GitHubSyncSubjectKind.Issue &&
        kind !== GitHubSyncSubjectKind.Project)
    ) {
      return notFoundResponse("Sync conflict");
    }
    const parsed = await parseBody(request, gitHubSyncConflictResolutionSchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const result = await githubSyncConflictService.resolve(
      user.organizationId,
      user.id,
      kind,
      id,
      parsed.body
    );
    if (!result.ok) {
      if (result.error.status === 404) {
        return notFoundResponse("Sync conflict");
      }
      if (result.error.status === 409) {
        return conflictResponse(result.error.code);
      }
      return badRequestResponse(result.error.code);
    }
    waitUntil(githubIssueSyncWorker.run(user.organizationId));
    return successResponse(result.value);
  } catch (error) {
    return errorResponse("Unable to resolve sync conflict", error);
  }
});
