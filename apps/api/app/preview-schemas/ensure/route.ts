import "server-only";

import { success } from "@repo/api/src/types/common";
import { normalizePreviewSchemaName } from "@repo/database/schema-utils";
import { deriveBranchSchemaName } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { sanitizeOperatorMessageFragment } from "@repo/database/scripts/migrate-deploy-recovery";
import { VibeEnvironmentMode } from "@repo/database/scripts/vibe-environment";
import { parseError } from "@repo/observability/error";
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
import {
  ENSURE_DEADLINE_RESERVE_MS,
  ENSURE_PUBLIC_MIGRATE_ALLOWANCE_MS,
  ENSURE_ROUTE_CEILING_MS,
  EnsureFailureReason,
  EnsureTarget,
} from "./constants";
import { ensureSchemaAtHead } from "./service";

export const maxDuration = 300;

const ensureRequestValidator = z.object({
  branch: repoBranchSchema,
  target: z.enum([EnsureTarget.Preview, EnsureTarget.Public]).optional(),
  vibeEnvironment: z
    .enum([VibeEnvironmentMode.Seeded, VibeEnvironmentMode.Blank])
    .optional(),
});

function resolveTargetSchema(
  branch: string,
  target: EnsureTarget | undefined
): string | null {
  return target === EnsureTarget.Public
    ? null
    : deriveBranchSchemaName(branch, normalizePreviewSchemaName);
}

async function handlePost(request: NextRequest): Promise<Response> {
  const startedAt = Date.now();
  try {
    const authError = await validateGitHubOidcToken(request, {
      caller: GitHubOidcCaller.PreviewSchemaEnsure,
    });
    if (authError) {
      return authError;
    }

    const { body, errorResponse: parseErrorResponse } =
      await parsePreviewSchemaRequestBody(request, ensureRequestValidator);
    if (parseErrorResponse) {
      return parseErrorResponse;
    }

    const { branch, target, vibeEnvironment } = body;
    if (vibeEnvironment !== undefined && target === EnsureTarget.Public) {
      return errorResponse(
        "A vibe environment is a branch preview schema; it cannot target public",
        null,
        400
      );
    }
    const schema = resolveTargetSchema(branch, target);
    const budgetMs = Math.max(
      1,
      ENSURE_ROUTE_CEILING_MS -
        ENSURE_DEADLINE_RESERVE_MS -
        (Date.now() - startedAt)
    );
    const result = await ensureSchemaAtHead(branch, schema, {
      budgetMs,
      ...(target === EnsureTarget.Public
        ? {
            gateBudgetMs: Math.max(
              1,
              budgetMs - ENSURE_PUBLIC_MIGRATE_ALLOWANCE_MS
            ),
          }
        : {}),
      ...(vibeEnvironment === undefined ? {} : { vibeEnvironment }),
    });

    if (!result.ok) {
      return errorResponse(
        result.message,
        null,
        statusForFailure(result.reason)
      );
    }

    if (
      vibeEnvironment !== undefined &&
      result.vibeEnvironment?.mode !== vibeEnvironment
    ) {
      return errorResponse(
        `Schema "${result.schema}" was ensured but is not marked as a ${vibeEnvironment} vibe environment`,
        null,
        500
      );
    }

    const { ok, ...ensured } = result;
    return NextResponse.json(success(ensured));
  } catch (error) {
    return errorResponse(
      `Failed to ensure a schema: ${sanitizeOperatorMessageFragment(parseError(error))}`,
      null,
      500
    );
  }
}

const FAILURE_STATUS: Record<EnsureFailureReason, number> = {
  [EnsureFailureReason.HostNotAllowed]: 403,
  [EnsureFailureReason.TimedOut]: 504,
  [EnsureFailureReason.Failed]: 500,
  [EnsureFailureReason.Contended]: 503,
};

function statusForFailure(reason: EnsureFailureReason): number {
  return FAILURE_STATUS[reason];
}

export const POST = withRequestCompleted(handlePost);
