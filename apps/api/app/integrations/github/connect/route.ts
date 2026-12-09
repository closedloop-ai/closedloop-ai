import type { ConnectGitHubResponse } from "@repo/api/src/types/github";
import { GitHubBackfillStatus } from "@repo/api/src/types/github";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { organizationsService } from "@/app/organizations/service";
import { withAuth } from "@/lib/auth/with-auth";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import type { GitHubBackfillStart } from "../backfill-service";
import { githubBackfillService } from "../backfill-service";
import { githubService } from "../service";
import { claimGitHubInstallationValidator } from "../validators";

export const maxDuration = 300;

export const POST = withAuth<
  ConnectGitHubResponse,
  "/integrations/github/connect"
>(async ({ clerkOrgId, user }, request) => {
  const { body, errorResponse: parseError } = await parseBody(
    request,
    claimGitHubInstallationValidator
  );

  if (parseError) {
    return parseError;
  }

  const organization = await organizationsService.findByClerkId(clerkOrgId);

  if (!organization) {
    return errorResponse("Organization not found", null, 404);
  }

  const result = await githubService.claimGitHubInstallation({
    installationId: body.installationId,
    organizationId: organization.id,
    userId: user.id,
  });

  switch (result.status) {
    case "connected": {
      let start: GitHubBackfillStart;
      try {
        start = await githubBackfillService.startPostConnectBackfill({
          organizationId: organization.id,
          approvedForVisibleWrites: true,
          bypassCooldown: true,
        });
      } catch (error) {
        log.error("github.connect.backfill_claim_failed", {
          error,
          organizationId: organization.id,
        });
        return successResponse({
          connected: true,
          backfill: { status: GitHubBackfillStatus.Degraded },
        });
      }
      if (start.claimed) {
        waitUntil(
          start.completion.catch((error: unknown) => {
            log.error("github.connect.background_backfill_failed", {
              error,
              organizationId: organization.id,
            });
          })
        );
      }
      return successResponse({
        connected: true,
        backfill: { status: GitHubBackfillStatus.Running },
      });
    }
    case "requires_confirmation":
      return successResponse({
        connected: false,
        status: "requires_confirmation",
        priorAccount: result.priorAccount,
        newAccount: result.newAccount,
        newInstallationId: result.newInstallationId,
      });
    default:
      return errorResponse(
        result.error,
        null,
        400,
        result.code ? { code: result.code } : undefined
      );
  }
});
