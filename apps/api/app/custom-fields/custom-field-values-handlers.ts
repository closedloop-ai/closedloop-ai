import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import "server-only";

import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type {
  CustomFieldEntityType,
  CustomFieldEntityType as CustomFieldEntityTypeValue,
  CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { z } from "zod";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  optionalSingleArtifactEditSurface,
  SINGLE_ARTIFACT_EDIT_SURFACE_ERROR,
} from "@/lib/single-artifact-edit-surface";
import {
  type ArtifactCustomFieldValueError,
  ArtifactCustomFieldValueErrorKind,
} from "./artifact-custom-field-value-contract";
import { artifactCustomFieldValueService } from "./artifact-custom-field-value-service";
import { recordCustomFieldValueWrite } from "./custom-field-value-receipt";
import { customFieldValuesService } from "./values-service";

const setCustomFieldValueValidator = z.object({
  value: z.union([z.string(), z.number(), z.array(z.string()), z.null()]),
  surface: optionalSingleArtifactEditSurface,
});

export function makeCustomFieldValuesHandlers(
  entityType: Exclude<
    CustomFieldEntityTypeValue,
    typeof CustomFieldEntityType.Project
  >
) {
  const GET = withAnyAuth<CustomFieldValueDetail[]>(
    async ({ user }, _request, params) => {
      const { id } = await params;

      try {
        const values = await customFieldValuesService.getValuesForEntity(
          entityType,
          id,
          user.organizationId
        );
        return successResponse(values);
      } catch (error) {
        return errorResponse("Failed to list custom field values", error);
      }
    }
  );

  const PUT = withAnyAuth<CustomFieldValueDetail | { deleted: true }, string>(
    withOperationReceipts<CustomFieldValueDetail | { deleted: true }, string>(
      OperationKind.UpdateFields,
      async ({ user, authMethod }, request, params, receipts) => {
        const { id, fieldId } = await params;

        const { body, errorResponse: parseError } = await parseBody(
          request,
          setCustomFieldValueValidator
        );
        if (parseError) {
          return parseError;
        }
        const analytics = createArtifactFieldEditAnalyticsContext({
          organizationId: user.organizationId,
          userId: user.id,
          authMethod,
          surface: body.surface,
        });
        const recordWrite = recordCustomFieldValueWrite(receipts, id, fieldId);

        try {
          if (body.value === null) {
            await artifactCustomFieldValueService.clear(
              {
                fieldId,
                entityType,
                entityId: id,
                organizationId: user.organizationId,
                context: {
                  actor: { userId: user.id, authMethod },
                  receipt: analytics.receiptContext,
                },
              },
              recordWrite
            );
            scheduleGitHubIssueSync(user.organizationId);
            return deleteResponse(receipts.receipt);
          }

          const result = await artifactCustomFieldValueService.set(
            {
              fieldId,
              entityType,
              entityId: id,
              organizationId: user.organizationId,
              rawValue: body.value,
              context: {
                actor: { userId: user.id, authMethod },
                receipt: analytics.receiptContext,
              },
            },
            recordWrite
          );
          if (!result.ok) {
            if (
              result.error.kind ===
              ArtifactCustomFieldValueErrorKind.InvalidValue
            ) {
              analytics.capture({
                field: ArtifactFieldEditField.CustomField,
                result: ArtifactFieldEditOutcome.ValidationFailed,
                artifactCount: 1,
              });
            }
            return valueWriteErrorResponse(result.error, entityType);
          }
          scheduleGitHubIssueSync(user.organizationId);
          return successResponse(
            withOperationReceipt(result.value.value, receipts)
          );
        } catch (error) {
          return errorResponse("Failed to set custom field value", error);
        }
      }
    ),
    { requiredScopes: ["write"] }
  );

  const DELETE = withAnyAuth<{ deleted: true }, string>(
    withOperationReceipts(
      OperationKind.UpdateFields,
      async ({ user, authMethod }, request, params, receipts) => {
        const { id, fieldId } = await params;

        try {
          const claimedSurface = new URL(request.url).searchParams.get(
            "surface"
          );
          const parsedSurface = optionalSingleArtifactEditSurface.safeParse(
            claimedSurface ?? undefined
          );
          if (!parsedSurface.success) {
            return badRequestResponse(SINGLE_ARTIFACT_EDIT_SURFACE_ERROR);
          }
          const analytics = createArtifactFieldEditAnalyticsContext({
            organizationId: user.organizationId,
            userId: user.id,
            authMethod,
            surface: parsedSurface.data,
          });
          await artifactCustomFieldValueService.clear(
            {
              fieldId,
              entityType,
              entityId: id,
              organizationId: user.organizationId,
              context: {
                actor: { userId: user.id, authMethod },
                receipt: analytics.receiptContext,
              },
            },
            recordCustomFieldValueWrite(receipts, id, fieldId)
          );
          scheduleGitHubIssueSync(user.organizationId);
          return deleteResponse(receipts.receipt);
        } catch (error) {
          return errorResponse("Failed to clear custom field value", error);
        }
      }
    ),
    { requiredScopes: ["delete"] }
  );

  return { GET, PUT, DELETE };
}

function valueWriteErrorResponse(
  error: ArtifactCustomFieldValueError,
  entityType: string
) {
  if (error.kind === ArtifactCustomFieldValueErrorKind.EntityNotFound) {
    return notFoundResponse(entityType);
  }
  if (error.kind === ArtifactCustomFieldValueErrorKind.FieldNotFound) {
    return notFoundResponse("Custom field");
  }
  if (error.kind === ArtifactCustomFieldValueErrorKind.InvalidValue) {
    return badRequestResponse(error.message);
  }
  return errorResponse(
    "Failed to set custom field value",
    new Error(error.message)
  );
}
