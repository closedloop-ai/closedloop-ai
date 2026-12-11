import "server-only";

import { success } from "@repo/api/src/types/common";
import { normalizePreviewSchemaName } from "@repo/database/schema-utils";
import { deriveBranchSchemaName } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { sanitizeOperatorMessageFragment } from "@repo/database/scripts/migrate-deploy-recovery";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  GitHubOidcCaller,
  validateGitHubOidcToken,
} from "@/lib/auth/github-oidc-auth";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { repoBranchSchema } from "@/lib/repo-validator-helpers";
import { errorResponse } from "@/lib/route-utils";
import { parsePreviewSchemaRequestBody } from "../request-body";
import { SeedFailureReason } from "./constants";
import { seedPreviewSchema } from "./service";

export const maxDuration = 300;

const seedRequestValidator = z.object({
  branch: repoBranchSchema,
});

const UNEXPECTED_SEED_FAILURE_MESSAGE =
  "Failed to seed a schema: the request failed before the seed ran; see the api-stage logs for this request";

const STATUS_BY_REASON: Record<SeedFailureReason, number> = {
  [SeedFailureReason.HostNotAllowed]: 403,
  [SeedFailureReason.NotAPreviewSchema]: 400,
  [SeedFailureReason.AlreadyRunning]: 409,
  [SeedFailureReason.Failed]: 500,
};

async function handlePost(request: NextRequest): Promise<Response> {
  try {
    const authError = await validateGitHubOidcToken(request, {
      caller: GitHubOidcCaller.PreviewSchemaSeed,
    });
    if (authError) {
      return authError;
    }

    const { body, errorResponse: parseErrorResponse } =
      await parsePreviewSchemaRequestBody(request, seedRequestValidator);
    if (parseErrorResponse) {
      return parseErrorResponse;
    }

    const schema = deriveBranchSchemaName(
      body.branch,
      normalizePreviewSchemaName
    );
    const result = await seedPreviewSchema(body.branch, schema);

    if (!result.ok) {
      return errorResponse(
        result.message,
        null,
        STATUS_BY_REASON[result.reason]
      );
    }

    const { ok, ...seeded } = result;
    return NextResponse.json(success(seeded));
  } catch (error) {
    log.error(UNEXPECTED_SEED_FAILURE_MESSAGE, {
      error: sanitizeOperatorMessageFragment(parseError(error)),
    });
    return errorResponse(UNEXPECTED_SEED_FAILURE_MESSAGE, null, 500);
  }
}

export const POST = withRequestCompleted(handlePost);
