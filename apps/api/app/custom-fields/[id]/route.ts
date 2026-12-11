import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { githubNativeProjectFieldService } from "@/app/integrations/github/issue-sync/project-field-mutation-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  machineUpdateReceipt,
  machineWriteReceipt,
} from "@/lib/machine-write-receipt";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  conflictResponse,
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { requireCustomFieldsAdmin } from "../custom-fields-admin-gate";
import {
  customFieldsService,
  DuplicateNameError,
  IncompatibleNumberFormatError,
  IncompatibleReferenceSourcesError,
} from "../service";
import { ReservedNameError } from "../utils";
import { updateCustomFieldValidator } from "../validators";

export const GET = withAnyAuth<CustomFieldWithOptions, "/custom-fields/[id]">(
  async ({ user }, _, params) => {
    try {
      const { id } = await params;
      const field = await customFieldsService.findById(id, user.organizationId);

      if (!field) {
        return notFoundResponse("Custom field");
      }

      return successResponse(field);
    } catch (error) {
      return errorResponse("Failed to fetch custom field", error);
    }
  }
);

export const PUT = withAnyAuth<CustomFieldWithOptions, "/custom-fields/[id]">(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user, clerkOrgId, clerkUserId }, request, params, receipts) => {
      try {
        const denial = await requireCustomFieldsAdmin(clerkOrgId, clerkUserId);
        if (denial) {
          return denial;
        }

        const { id } = await params;
        const { body, errorResponse: parseError } = await parseBody(
          request,
          updateCustomFieldValidator
        );
        if (parseError) {
          return parseError;
        }

        const field = await customFieldsService.findById(
          id,
          user.organizationId
        );
        if (!field) {
          return notFoundResponse("Custom field");
        }

        const updated = await customFieldsService.updateField(
          id,
          user.organizationId,
          body,
          await githubNativeProjectFieldService.recordDefinitionWrite(
            user.organizationId,
            user.id,
            id,
            receipts.whenRecording((tx, { changedFields }) =>
              receipts.record(
                tx,
                machineUpdateReceipt(
                  OperationKind.OrganizationWrite,
                  changedFields
                )
              )
            )
          )
        );

        scheduleGitHubIssueSync(user.organizationId);
        return successResponse(withOperationReceipt(updated, receipts));
      } catch (error) {
        if (error instanceof DuplicateNameError) {
          return conflictResponse("Custom field with this name already exists");
        }
        if (error instanceof ReservedNameError) {
          return conflictResponse(error.message);
        }
        if (error instanceof IncompatibleNumberFormatError) {
          return badRequestResponse(error.message);
        }
        if (error instanceof IncompatibleReferenceSourcesError) {
          return badRequestResponse(error.message);
        }
        return errorResponse("Failed to update custom field", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

export const DELETE = withAnyAuth<{ deleted: true }, "/custom-fields/[id]">(
  withOperationReceipts(
    OperationKind.OrganizationWrite,
    async ({ user, clerkOrgId, clerkUserId }, _, params, receipts) => {
      try {
        const denial = await requireCustomFieldsAdmin(clerkOrgId, clerkUserId);
        if (denial) {
          return denial;
        }

        const { id } = await params;

        const field = await customFieldsService.findById(
          id,
          user.organizationId
        );
        if (!field) {
          return notFoundResponse("Custom field");
        }

        await customFieldsService.deleteField(
          id,
          user.organizationId,
          await githubNativeProjectFieldService.recordDefinitionWrite(
            user.organizationId,
            user.id,
            id,
            receipts.whenRecording((tx) =>
              receipts.record(
                tx,
                machineWriteReceipt(OperationKind.OrganizationWrite, true)
              )
            )
          )
        );
        scheduleGitHubIssueSync(user.organizationId);
        return deleteResponse(receipts.receipt);
      } catch (error) {
        return errorResponse("Failed to delete custom field", error);
      }
    }
  ),
  { requiredScopes: ["delete"] }
);
