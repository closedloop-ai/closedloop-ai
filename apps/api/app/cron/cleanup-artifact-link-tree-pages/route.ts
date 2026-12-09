import { artifactLinksService } from "@/app/artifact-links/service";
import { projectTreeService } from "@/app/artifacts/project-tree-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { errorResponse, successResponse } from "@/lib/route-utils";

export const maxDuration = 300;

const MARK_FOLD_FAILED = "Project tree sort mark fold failed";

export async function GET(request: Request): Promise<Response> {
  const denied = validateCronSecret(
    request,
    "[cleanup-artifact-link-tree-pages]"
  );
  if (denied) {
    return denied;
  }
  // Separate failure domains: neither sweep's failure skips or hides the other.
  const [pages, marks] = await Promise.allSettled([
    artifactLinksService.sweepExpiredTreePages(),
    projectTreeService.foldSortMarks(),
  ]);
  if (pages.status === "rejected") {
    if (marks.status === "rejected") {
      errorResponse(MARK_FOLD_FAILED, marks.reason);
    }
    return errorResponse(
      "Artifact link tree page cleanup failed",
      pages.reason
    );
  }
  if (marks.status === "rejected") {
    return errorResponse(MARK_FOLD_FAILED, marks.reason);
  }
  return successResponse({ deleted: pages.value, ...marks.value });
}
