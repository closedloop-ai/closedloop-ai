import {
  ArtifactLinkErrorCode,
  DUPLICATE_ARTIFACT_LINK_MESSAGE,
  SELF_ARTIFACT_LINK_MESSAGE,
} from "@repo/api/src/types/artifact-link-messages";
import type { ApiResult } from "@repo/api/src/types/common";
import { ProjectArtifactPlacementErrorReason } from "@repo/api/src/types/project-artifact-placement";
import { Status } from "@repo/api/src/types/result";
import type { NextResponse } from "next/server";
import type { z } from "zod";
import {
  PLACEMENT_CYCLE_MESSAGE,
  PLACEMENT_MAX_DEPTH_MESSAGE,
} from "@/app/documents/project-artifact-placement-messages";
import {
  badRequestResponse,
  conflictResponse,
  formatZodErrors,
} from "@/lib/route-utils";
import type { CreateArtifactLinkFailure } from "./service";

export function createArtifactLinkFailureResponse(
  error: CreateArtifactLinkFailure
): NextResponse<ApiResult<never>> {
  if (error === Status.Conflict) {
    return conflictResponse(DUPLICATE_ARTIFACT_LINK_MESSAGE);
  }
  if (error === Status.BadRequest) {
    return badRequestResponse(SELF_ARTIFACT_LINK_MESSAGE, {
      code: ArtifactLinkErrorCode.SelfLink,
    });
  }
  if (error === ProjectArtifactPlacementErrorReason.Cycle) {
    return badRequestResponse(PLACEMENT_CYCLE_MESSAGE, { code: error });
  }
  if (error === ProjectArtifactPlacementErrorReason.MaxDepth) {
    return badRequestResponse(PLACEMENT_MAX_DEPTH_MESSAGE, { code: error });
  }
  const exhaustive: never = error;
  throw new Error(`Unmapped artifact-link failure ${String(exhaustive)}`);
}

export function selfLinkValidationResponse(
  issues: z.core.$ZodIssue[] | undefined
): NextResponse<ApiResult<never>> | null {
  if (!issues?.some(isSelfLinkIssue)) {
    return null;
  }
  return badRequestResponse(formatZodErrors(issues), {
    code: ArtifactLinkErrorCode.SelfLink,
  });
}

function isSelfLinkIssue(issue: z.core.$ZodIssue): boolean {
  return (
    issue.code === "custom" &&
    issue.params?.code === ArtifactLinkErrorCode.SelfLink
  );
}
