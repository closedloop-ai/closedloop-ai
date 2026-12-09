import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { ApiResult } from "@repo/api/src/types/common";
import { conflictBody } from "@repo/api/src/types/common";
import {
  type BulkRankArtifactsResponse,
  bulkRankArtifactsValidator,
  type ProjectRankStateResponse,
} from "@repo/api/src/types/project-artifact-bulk-rank";
import { Status } from "@repo/api/src/types/result";
import { NextResponse } from "next/server";
import { artifactBulkRankService } from "@/app/documents/artifact-bulk-rank-service";
import { recordBulkRankReceipts } from "@/app/projects/project-artifact-order-receipts";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveProjectId } from "@/lib/identifier-utils";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { projectsService } from "../../../service";

export const GET = withAnyAuth<
  ProjectRankStateResponse,
  "/projects/[id]/artifacts/rank"
>(async ({ user }, _request, params) => {
  try {
    const { id: projectIdentifier } = await params;
    const projectId = await resolveOrgProjectId(
      projectIdentifier,
      user.organizationId
    );
    if (!projectId) {
      return notFoundResponse("Project");
    }

    const state = await artifactBulkRankService.getRankState(
      projectId,
      user.organizationId
    );
    return successResponse({
      rankEpoch: state.rankEpoch,
      orderedArtifactIds: state.orderedRootIds,
    });
  } catch (error) {
    return errorResponse("Failed to read project rank state", error);
  }
});

export const POST = withAnyAuth<
  BulkRankArtifactsResponse,
  "/projects/[id]/artifacts/rank"
>(
  withOperationReceipts(
    OperationKind.Move,
    async ({ user }, request, params, receipts) => {
      try {
        const { id: projectIdentifier } = await params;
        const projectId = await resolveOrgProjectId(
          projectIdentifier,
          user.organizationId
        );
        if (!projectId) {
          return notFoundResponse("Project");
        }

        const { body, errorResponse: parseError } = await parseBody(
          request,
          bulkRankArtifactsValidator
        );
        if (parseError) {
          return parseError;
        }

        const result = await artifactBulkRankService.bulkRankArtifacts(
          projectId,
          user.organizationId,
          body,
          user.id,
          receipts.whenRecording((tx, written) =>
            recordBulkRankReceipts(tx, receipts, written)
          )
        );

        if (result.ok) {
          return successResponse({ ranked: true as const, ...result.value });
        }
        if (result.error.status === Status.Conflict) {
          const detail = result.error.conflict;
          if (!detail) {
            return conflictResponse(result.error.message);
          }
          return NextResponse.json(conflictBody(result.error.message, detail), {
            status: Status.Conflict,
          }) as NextResponse<ApiResult<never>>;
        }
        return badRequestResponse(result.error.message);
      } catch (error) {
        return errorResponse("Failed to apply bulk artifact rank", error);
      }
    }
  )
);

async function resolveOrgProjectId(
  projectIdentifier: string,
  organizationId: string
): Promise<string | null> {
  const resolvedProjectId = await resolveProjectId(
    projectIdentifier,
    organizationId
  );
  if (!resolvedProjectId) {
    return null;
  }
  const project = await projectsService.findById(
    resolvedProjectId,
    organizationId
  );
  return project ? project.id : null;
}
