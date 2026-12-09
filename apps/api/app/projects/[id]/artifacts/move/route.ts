import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { failure } from "@repo/api/src/types/common";
import {
  type MoveArtifactRequest,
  type MoveArtifactResponse,
  MovePosition,
} from "@repo/api/src/types/project-artifact-move";
import { Status } from "@repo/api/src/types/result";
import { NextResponse } from "next/server";
import { documentService } from "@/app/documents/document-service";
import { moveArtifactValidator } from "@/app/documents/validators";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId, resolveProjectId } from "@/lib/identifier-utils";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { projectsService } from "../../../service";

export const POST = withAnyAuth<
  MoveArtifactResponse,
  "/projects/[id]/artifacts/move"
>(
  withOperationReceipts(
    OperationKind.Move,
    async ({ user }, request, params, receipts) => {
      try {
        const { id: projectIdentifier } = await params;
        const resolvedProjectId = await resolveProjectId(
          projectIdentifier,
          user.organizationId
        );
        if (!resolvedProjectId) {
          return notFoundResponse("Project");
        }
        const project = await projectsService.findById(
          resolvedProjectId,
          user.organizationId
        );
        if (!project) {
          return notFoundResponse("Project");
        }

        const { body, errorResponse: parseError } = await parseBody(
          request,
          moveArtifactValidator
        );
        if (parseError) {
          return parseError;
        }

        const artifactId = await resolveDocumentId(
          body.artifactId,
          user.organizationId
        );
        if (!artifactId) {
          return notFoundResponse("Artifact");
        }
        const expectedOrder = body.expectedOrder;
        let resolvedBody: MoveArtifactRequest = {
          artifactId,
          position: body.position,
          ...(expectedOrder ? { expectedOrder } : {}),
        };
        if (
          body.position === MovePosition.Before ||
          body.position === MovePosition.After
        ) {
          const referenceArtifactId = await resolveDocumentId(
            body.referenceArtifactId,
            user.organizationId
          );
          if (!referenceArtifactId) {
            return notFoundResponse("Reference artifact");
          }
          resolvedBody = {
            artifactId,
            position: body.position,
            referenceArtifactId,
            ...(expectedOrder ? { expectedOrder } : {}),
          };
        }

        const result = await documentService.moveArtifact(
          project.id,
          user.organizationId,
          resolvedBody,
          receipts.whenRecording((tx, { positionChanged }) =>
            receipts.record(
              tx,
              positionChanged
                ? {
                    operationKind: OperationKind.Move,
                    outcome: OperationReceiptOutcome.Committed,
                    targetArtifactId: artifactId,
                    changedFields: ["sortOrder"],
                  }
                : {
                    operationKind: OperationKind.Move,
                    outcome: OperationReceiptOutcome.NoOp,
                    targetArtifactId: artifactId,
                  }
            )
          )
        );

        if (result.ok) {
          return successResponse(
            withOperationReceipt(
              { moved: true as const, ...result.value },
              receipts
            )
          );
        }
        if (result.error.status === Status.Conflict) {
          return conflictResponse(result.error.message);
        }
        if (result.error.status === Status.NotFound) {
          return NextResponse.json(failure(result.error.message), {
            status: 404,
          });
        }
        return badRequestResponse(result.error.message);
      } catch (error) {
        return errorResponse("Failed to move artifact", error);
      }
    }
  )
);
