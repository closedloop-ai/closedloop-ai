import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { Status } from "@repo/api/src/types/result";
import { userAuditActor } from "@/app/audit/audit-emit-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveProjectId } from "@/lib/identifier-utils";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import {
  type OperationReceiptRecorder,
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  dispatchOwnershipNotification,
  notificationActorKindForAuth,
} from "@/lib/ownership-notifications";
import { writeInShape } from "@/lib/record-write-in-transaction";

import {
  badRequestResponse,
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { applyProjectCustomFieldsInTransaction } from "../../custom-fields/project-custom-field-values";
import {
  applyCustomFieldsOrErrorResponse,
  customFieldsPreflightResponse,
  customFieldWriteErrorResponse,
  mergeCustomFieldsIntoResponse,
} from "../../custom-fields/route-helpers";
import { dispatchProjectChangeAuditEvents } from "../project-change-audit";
import { projectDeleteReceiptWrite } from "../project-operation-receipt";
import { projectUpdateReceiptWrite } from "../project-update-receipt";
import {
  InvalidProjectTeamsError,
  InvalidProjectTeamsReason,
  projectsService,
} from "../service";
import {
  TeamRequirementVerb,
  teamRequirementErrorResponse,
  unresolvedTeamErrorResponse,
} from "../team-requirement";
import { updateProjectValidator } from "../validators";

export const GET = withAnyAuth<ProjectWithDetails, "/projects/[id]">(
  async ({ user }, _, params) => {
    try {
      const { id } = await params;
      const resolvedId = await resolveProjectId(id, user.organizationId);
      if (!resolvedId) {
        return notFoundResponse("Project");
      }

      const project = await projectsService.findById(
        resolvedId,
        user.organizationId
      );

      if (!project) {
        return notFoundResponse("Project");
      }

      const response = await mergeCustomFieldsIntoResponse(
        project,
        CustomFieldEntityType.Project,
        user.organizationId
      );

      return successResponse(response);
    } catch (error) {
      return errorResponse("Failed to fetch project", error);
    }
  }
);

export const PUT = withAnyAuth<ProjectWithDetails, "/projects/[id]">(
  withOperationReceipts(
    OperationKind.ProjectWrite,
    async ({ user, authMethod }, request, params, receipts) => {
      try {
        const { id } = await params;
        const resolvedId = await resolveProjectId(id, user.organizationId);
        if (!resolvedId) {
          return notFoundResponse("Project");
        }

        const {
          body,
          rawBody,
          errorResponse: parseError,
          issues,
        } = await parseBody(request, updateProjectValidator);
        if (parseError) {
          return (
            (await teamRequirementErrorResponse({
              issues,
              rawBody,
              organizationId: user.organizationId,
              verb: TeamRequirementVerb.Update,
            })) ?? parseError
          );
        }

        const { customFields, ...projectInput } = body;

        const existing = await projectsService.findById(
          resolvedId,
          user.organizationId
        );
        if (!existing) {
          return notFoundResponse("Project");
        }

        const customFieldsPreflight = await customFieldsPreflightResponse(
          customFields,
          resolvedId,
          CustomFieldEntityType.Project,
          user.organizationId
        );
        if (customFieldsPreflight) {
          return customFieldsPreflight;
        }

        const recordUpdate = projectUpdateRecord(
          receipts,
          customFields,
          resolvedId,
          user.organizationId
        );
        const updateResult = await projectsService.update(
          resolvedId,
          user.organizationId,
          projectInput,
          recordUpdate,
          user.id
        );
        if (!updateResult.ok) {
          return updateResult.error.status === Status.Conflict
            ? statusMutationErrorResponse(updateResult.error)
            : badRequestResponse(updateResult.error.message);
        }
        const { project: updated, previous } = updateResult.value;
        scheduleGitHubIssueSync(user.organizationId);

        if (!(updated && previous)) {
          return notFoundResponse("Project");
        }

        dispatchProjectChangeAuditEvents({
          organizationId: user.organizationId,
          projectId: updated.id,
          actor: userAuditActor(user.id),
          before: { status: previous.status, priority: previous.priority },
          after: { status: updated.status, priority: updated.priority },
        });

        const customFieldsFailure = await writeInShape(recordUpdate, {
          unrecorded: () =>
            applyCustomFieldsOrErrorResponse(
              customFields,
              resolvedId,
              CustomFieldEntityType.Project,
              user.organizationId
            ),
          recorded: () => Promise.resolve(null),
        });
        if (customFields) {
          scheduleGitHubIssueSync(user.organizationId);
        }
        if (customFieldsFailure) {
          return customFieldsFailure;
        }

        const projectWithDetails = await projectsService.findById(
          resolvedId,
          user.organizationId
        );

        if (!projectWithDetails) {
          return errorResponse(
            "Project updated but could not be retrieved",
            new Error("Project not found")
          );
        }

        if (projectInput.assigneeId !== undefined) {
          dispatchOwnershipNotification({
            organizationId: user.organizationId,
            projectId: projectWithDetails.id,
            previousAssigneeId: previous.assigneeId,
            assigneeId: projectInput.assigneeId,
            actorId: user.id,
            actorKind: notificationActorKindForAuth(authMethod),
          });
        }
        return successResponse(
          withOperationReceipt(projectWithDetails, receipts)
        );
      } catch (error) {
        return await projectUpdateErrorResponse(error, user.organizationId);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

export const DELETE = withAnyAuth<{ deleted: true }, "/projects/[id]">(
  withOperationReceipts(
    OperationKind.ProjectWrite,
    async ({ user }, _, params, receipts) => {
      try {
        const { id } = await params;
        const resolvedId = await resolveProjectId(id, user.organizationId);
        if (!resolvedId) {
          return notFoundResponse("Project");
        }

        await projectsService.delete(
          resolvedId,
          user.organizationId,
          receipts.whenRecording((tx) =>
            receipts.record(tx, projectDeleteReceiptWrite())
          )
        );
        return deleteResponse(receipts.receipt);
      } catch (error) {
        return errorResponse("Failed to delete project", error);
      }
    }
  ),
  { requiredScopes: ["delete"] }
);

function projectUpdateRecord(
  receipts: OperationReceiptRecorder,
  customFields: Record<string, string | number | string[] | null> | undefined,
  projectId: string,
  organizationId: string
) {
  return receipts.whenRecording<{ changedFields: string[] }>(
    async (tx, { changedFields }) => {
      const movedCustomFieldIds = customFields
        ? await applyProjectCustomFieldsInTransaction(
            tx,
            customFields,
            projectId,
            organizationId
          )
        : [];
      await receipts.record(
        tx,
        projectUpdateReceiptWrite(changedFields, movedCustomFieldIds)
      );
    }
  );
}

async function projectUpdateErrorResponse(
  error: unknown,
  organizationId: string
) {
  const customFieldsRefusal = customFieldWriteErrorResponse(error);
  if (customFieldsRefusal) {
    return customFieldsRefusal;
  }
  if (error instanceof InvalidProjectTeamsError) {
    if (error.reason === InvalidProjectTeamsReason.Unresolved) {
      return await unresolvedTeamErrorResponse({
        message: error.message,
        organizationId,
        verb: TeamRequirementVerb.Update,
      });
    }
    return badRequestResponse(error.message);
  }
  return errorResponse("Failed to update project", error);
}
