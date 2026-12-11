import "server-only";

import { sanitizeOperatorMessageFragment } from "@repo/database/scripts/migrate-deploy-recovery";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { NextRequest } from "next/server";
import {
  GitHubOidcCaller,
  validateGitHubOidcToken,
} from "@/lib/auth/github-oidc-auth";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { appliedMigrationsService } from "./service";

const UNEXPECTED_FAILURE_MESSAGE =
  "Unexpected failure while reading the applied migrations";

async function handleGet(request: NextRequest): Promise<Response> {
  try {
    const authError = await validateGitHubOidcToken(request, {
      caller: GitHubOidcCaller.PreviewSchemaAppliedMigrations,
    });
    if (authError) {
      return authError;
    }
    return successResponse({
      migrations: await appliedMigrationsService.list(),
      servingSha: appliedMigrationsService.servingSha(),
    });
  } catch (error) {
    log.error(UNEXPECTED_FAILURE_MESSAGE, {
      error: sanitizeOperatorMessageFragment(parseError(error)),
    });
    return errorResponse(UNEXPECTED_FAILURE_MESSAGE, null, 500);
  }
}

export const GET = withRequestCompleted(handleGet);
