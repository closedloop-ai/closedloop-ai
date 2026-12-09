import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import {
  ProjectStatus as ProjectStatusValues,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { z } from "zod";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { notificationActorKindForAuth } from "@/lib/ownership-notifications";
import {
  badRequestResponse,
  errorResponse,
  parseBody,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { customFieldValuesService } from "../custom-fields/values-service";
import { resolveDocumentListRecencyDays } from "../documents/document-list-query";
import { LIST_RECENCY_DAYS_QUERY_SCHEMA } from "../documents/document-list-validators";
import { parseProjectStatuses } from "./project-route-helpers";
import {
  InvalidProjectTeamsError,
  InvalidProjectTeamsReason,
  projectsService,
} from "./service";
import {
  TeamRequirementVerb,
  teamRequirementErrorResponse,
  unresolvedTeamErrorResponse,
} from "./team-requirement";
import { createProjectValidator } from "./validators";

export const GET = withAnyAuth<ProjectWithDetails[], "/projects">(
  async ({ user }, request) => {
    try {
      const querySchema = z
        .object({
          teamId: z.string().optional(),
          limit: z.coerce.number().int().positive().max(100).optional(),
          status: z.string().optional(),
          excludeStatus: z.string().optional(),
          recencyDays: LIST_RECENCY_DAYS_QUERY_SCHEMA.optional(),
        })
        .strict();

      const { params, errorResponse: queryError } = parseQueryParams(
        request,
        querySchema
      );
      if (queryError) {
        return queryError;
      }

      const { teamId, limit, status, excludeStatus, recencyDays } = params;
      const updatedWithinDays = resolveDocumentListRecencyDays({ recencyDays });
      const statusFilter = parseProjectStatuses(status);
      const excludeStatusFilter = parseProjectStatuses(excludeStatus);

      const hasExplicitStatusFilter =
        statusFilter !== undefined || excludeStatusFilter !== undefined;
      const defaultExcludeStatus = hasExplicitStatusFilter
        ? undefined
        : [ProjectStatusValues.Archived];
      const listOptions = {
        ...(limit ? { limit } : {}),
        ...(updatedWithinDays === undefined ? {} : { updatedWithinDays }),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(excludeStatusFilter ? { excludeStatus: excludeStatusFilter } : {}),
        ...(defaultExcludeStatus
          ? { excludeStatus: defaultExcludeStatus }
          : {}),
      };

      const projects = teamId
        ? await projectsService.findByTeam(
            teamId,
            user.organizationId,
            listOptions
          )
        : await projectsService.findByOrganization(
            user.organizationId,
            listOptions
          );

      const projectIds = projects.map((p) => p.id);
      const allValues =
        projectIds.length > 0
          ? await customFieldValuesService.getValuesForEntity(
              CustomFieldEntityType.Project,
              projectIds,
              user.organizationId
            )
          : [];

      const valuesByEntityId = new Map(
        projects.map((p) => [p.id, [] as typeof allValues])
      );
      for (const value of allValues) {
        const list = valuesByEntityId.get(value.entityId);
        if (list) {
          list.push(value);
        }
      }

      const projectsWithFields = projects.map((p) => ({
        ...p,
        customFields: valuesByEntityId.get(p.id) ?? [],
      }));

      return successResponse(projectsWithFields);
    } catch (error) {
      return errorResponse("Failed to fetch projects", error);
    }
  }
);

export const POST = withAnyAuth<ProjectWithDetails, "/projects">(
  withOperationReceipts(
    OperationKind.ProjectWrite,
    async ({ user, authMethod }, request, _params, receipts) => {
      try {
        const {
          body,
          rawBody,
          errorResponse: parseError,
          issues,
        } = await parseBody(request, createProjectValidator);
        if (parseError) {
          return (
            (await teamRequirementErrorResponse({
              issues,
              rawBody,
              organizationId: user.organizationId,
              verb: TeamRequirementVerb.Create,
            })) ?? parseError
          );
        }

        const created = await projectsService.create(
          user.organizationId,
          user.id,
          body,
          receipts.whenRecording((tx) =>
            receipts.record(tx, {
              operationKind: OperationKind.ProjectWrite,
              outcome: OperationReceiptOutcome.Committed,
            })
          ),
          notificationActorKindForAuth(authMethod)
        );
        if (!created.ok) {
          return badRequestResponse(created.error.message);
        }
        const project = created.value;

        const projectWithDetails = await projectsService.findById(
          project.id,
          user.organizationId
        );

        if (!projectWithDetails) {
          return errorResponse(
            "Project created but could not be retrieved",
            new Error("Project not found")
          );
        }

        return successResponse(
          withOperationReceipt(projectWithDetails, receipts)
        );
      } catch (error) {
        if (error instanceof InvalidProjectTeamsError) {
          if (error.reason === InvalidProjectTeamsReason.Unresolved) {
            return await unresolvedTeamErrorResponse({
              message: error.message,
              organizationId: user.organizationId,
              verb: TeamRequirementVerb.Create,
            });
          }
          return badRequestResponse(error.message);
        }
        return errorResponse("Failed to create project", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);
