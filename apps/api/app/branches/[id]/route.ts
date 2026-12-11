import type { UpdateBranchPriorityResponse } from "@repo/api/src/types/artifact-priority-mutation";
import {
  BRANCH_ROW_FIELD_EDIT,
  BranchPatchField,
} from "@repo/api/src/types/artifact-row-field-edit";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  BranchDetailChecksDelivery,
  type BranchSelectedPullRequestIdentity,
  branchDetailQuerySchema,
} from "@repo/api/src/types/branch-associated-pull-request";
import { ArtifactType, withDb } from "@repo/database";
import { branchDeleteReceiptWrite } from "@/app/branches/branch-delete-receipt";
import { updateBranchPriorityBodySchema } from "@/app/branches/branch-priority-validators";
import { branchSelectedPullRequestChecksService } from "@/app/branches/branch-selected-pull-request-checks-service";
import { branchService } from "@/app/branches/branch-service";
import { readBranchDetailForViewer } from "@/app/branches/read-branch-detail-for-viewer";
import { artifactBulkPriorityService } from "@/app/documents/artifact-bulk-priority-service";
import { singlePriorityReceiptRecorder } from "@/app/documents/single-priority-receipt";
import {
  captureSinglePriorityActivity,
  emitSinglePriorityRefusalAnalytics,
  emitSinglePrioritySideEffects,
} from "@/app/documents/single-priority-side-effects";
import { unsupportedRowFieldError } from "@/lib/artifact-row-field-refusal";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<BranchPageDetail, "/branches/[id]">(
  async (authContext, request, params) => {
    const { user } = authContext;
    const { params: query, errorResponse: parseErrorResponse } =
      parseQueryParams(request, branchDetailQuerySchema);
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    try {
      const { id } = await params;
      const detail = await readBranchDetailForViewer(
        authContext,
        id,
        selectedPullRequestIdentity(query)
      );
      const branch =
        detail && query.checks !== BranchDetailChecksDelivery.Lazy
          ? await branchSelectedPullRequestChecksService.enrichBranchDetail(
              user.organizationId,
              user.id,
              detail,
              request.signal
            )
          : detail;
      if (!branch) {
        return notFoundResponse("Branch");
      }
      return successResponse(branch);
    } catch (error) {
      return errorResponse("Failed to fetch branch", error);
    }
  },
  { requiredScopes: ["read"] }
);

function selectedPullRequestIdentity(query: {
  repositoryFullName?: string;
  pullRequestNumber?: number;
}): BranchSelectedPullRequestIdentity | undefined {
  return query.repositoryFullName && query.pullRequestNumber
    ? {
        repositoryFullName: query.repositoryFullName,
        pullRequestNumber: query.pullRequestNumber,
      }
    : undefined;
}

export const PATCH = withAnyAuth<
  UpdateBranchPriorityResponse,
  "/branches/[id]"
>(
  withOperationReceipts(
    OperationKind.UpdateFields,
    async ({ authMethod, user }, request, params, receipts) => {
      try {
        const { id } = await params;
        const {
          body,
          rawBody,
          errorResponse: parseError,
        } = await parseBody(request, updateBranchPriorityBodySchema);
        const unsupported = unsupportedRowFieldError(
          rawBody,
          BRANCH_ROW_FIELD_EDIT,
          Object.values(BranchPatchField)
        );
        if (unsupported) {
          return statusMutationErrorResponse(unsupported);
        }
        if (parseError) {
          return parseError;
        }
        const sideEffectInput = {
          user,
          authMethod,
          artifactId: id,
          artifactType: ArtifactType.BRANCH,
          priority: body.priority,
          ...(body.surface === undefined ? {} : { surface: body.surface }),
        } as const;
        const recordPriority = singlePriorityReceiptRecorder(receipts, id);
        const result = await withDb.tx(async (tx) => {
          const written = await artifactBulkPriorityService.updatePriority({
            artifactId: id,
            artifactType: ArtifactType.BRANCH,
            organizationId: user.organizationId,
            priority: body.priority,
            ...(body.expectedPriority === undefined
              ? {}
              : { expectedPriority: body.expectedPriority }),
          });
          if (written.ok) {
            await captureSinglePriorityActivity(tx, {
              ...sideEffectInput,
              written: written.value,
            });
            await recordPriority?.(tx, written.value);
          }
          return written;
        });
        if (!result.ok) {
          emitSinglePriorityRefusalAnalytics(
            sideEffectInput,
            result.error.status
          );
          return statusMutationErrorResponse(result.error);
        }
        emitSinglePrioritySideEffects({
          ...sideEffectInput,
          written: result.value,
        });
        return successResponse(
          withOperationReceipt({ id, priority: body.priority }, receipts)
        );
      } catch (error) {
        return errorResponse("Failed to update branch priority", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

export const DELETE = withAnyAuth<{ deleted: true }, "/branches/[id]">(
  withOperationReceipts(
    OperationKind.Delete,
    async ({ user }, _, params, receipts) => {
      try {
        const { id } = await params;
        const deleted = await branchService.deleteBranchArtifact(
          id,
          user.organizationId,
          receipts.whenRecording((tx, written) =>
            receipts.record(tx, branchDeleteReceiptWrite(written))
          )
        );
        if (!deleted) {
          return notFoundResponse("Branch");
        }
        return deleteResponse(receipts.receipt);
      } catch (error) {
        return errorResponse("Failed to delete branch", error);
      }
    }
  ),
  { requiredScopes: ["delete"] }
);
