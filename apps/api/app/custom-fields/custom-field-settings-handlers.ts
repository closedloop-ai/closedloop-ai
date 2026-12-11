import { githubNativeProjectFieldService } from "@/app/integrations/github/issue-sync/project-field-mutation-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import "server-only";

import {
  POSTGRES_INT4_MAX,
  POSTGRES_INT4_MIN,
} from "@closedloop-ai/loops-api/column-limits";
import {
  CustomFieldEntityType,
  type CustomFieldSettingWithOptions,
} from "@repo/api/src/types/custom-field";
import { z } from "zod";
import { requireOrgAdmin } from "@/lib/auth/org-admin";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { EntityNotFoundError, FieldNotFoundError } from "./custom-field-errors";
import { customFieldValuesService } from "./values-service";

const attachCustomFieldSettingValidator = z.object({
  customFieldId: z.uuid(),
  isImportant: z.boolean().optional(),
  isRequired: z.boolean().optional(),
  sortOrder: z
    .number()
    .int()
    .min(POSTGRES_INT4_MIN)
    .max(POSTGRES_INT4_MAX)
    .optional(),
});

/**
 * Factory that returns Next.js route handlers for custom field settings endpoints.
 *
 * POST and DELETE are admin-only (withAuth + `requireOrgAdmin` check).
 * GET uses withAnyAuth to support both API key and session clients.
 *
 * @param entityType - The entity type for the handler (Project, Workstream, Feature, Artifact).
 */
export function makeCustomFieldSettingsHandlers(
  entityType: CustomFieldEntityType
) {
  const POST = withAuth<CustomFieldSettingWithOptions>(
    async ({ user, clerkOrgId, clerkUserId }, request, params) => {
      const denial = await requireOrgAdmin(clerkOrgId, clerkUserId);
      if (denial) {
        return denial;
      }

      const { id } = await params;
      if (!isUuid(id)) {
        return notFoundResponse(entityType);
      }

      const { body, errorResponse: parseError } = await parseBody(
        request,
        attachCustomFieldSettingValidator
      );
      if (parseError) {
        return parseError;
      }

      try {
        const setting = await customFieldValuesService.attachField(
          body.customFieldId,
          entityType,
          id,
          user.organizationId,
          {
            customFieldId: body.customFieldId,
            isImportant: body.isImportant,
            isRequired: body.isRequired,
            sortOrder: body.sortOrder,
          },
          ...(entityType === CustomFieldEntityType.Project
            ? [
                async () => {
                  await githubNativeProjectFieldService.enqueueAttach(
                    user.organizationId,
                    user.id,
                    body.customFieldId,
                    id
                  );
                },
              ]
            : [])
        );
        scheduleGitHubIssueSync(user.organizationId);
        return successResponse(setting);
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return notFoundResponse(entityType);
        }
        if (error instanceof FieldNotFoundError) {
          return notFoundResponse("Custom field");
        }
        return errorResponse("Failed to attach custom field", error);
      }
    }
  );

  const GET = withAnyAuth<CustomFieldSettingWithOptions[]>(
    async ({ user }, _request, params) => {
      const { id } = await params;
      if (!isUuid(id)) {
        return notFoundResponse(entityType);
      }

      try {
        const settings = await customFieldValuesService.listSettings(
          entityType,
          id,
          user.organizationId
        );
        return successResponse(settings);
      } catch (error) {
        return errorResponse("Failed to list custom field settings", error);
      }
    }
  );

  const DELETE = withAuth<{ deleted: true }>(
    async ({ user, clerkOrgId, clerkUserId }, _request, params) => {
      const denial = await requireOrgAdmin(clerkOrgId, clerkUserId);
      if (denial) {
        return denial;
      }

      const { id, settingId } = await params;
      if (!isUuid(id)) {
        return notFoundResponse(entityType);
      }
      if (!isUuid(settingId)) {
        return notFoundResponse("Custom field");
      }

      try {
        await customFieldValuesService.detachField(
          settingId,
          entityType,
          id,
          user.organizationId,
          ...(entityType === CustomFieldEntityType.Project
            ? [
                async () => {
                  await githubNativeProjectFieldService.enqueueDetach(
                    user.organizationId,
                    user.id,
                    settingId,
                    id
                  );
                },
              ]
            : [])
        );
        scheduleGitHubIssueSync(user.organizationId);
        return deleteResponse();
      } catch (error) {
        if (error instanceof EntityNotFoundError) {
          return notFoundResponse(entityType);
        }
        return errorResponse("Failed to detach custom field", error);
      }
    }
  );

  return { POST, GET, DELETE };
}
