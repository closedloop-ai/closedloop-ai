import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { AgentSessionFieldMutationError } from "@repo/api/src/types/agent-session-field-mutation";
import { AGENT_SESSION_RENAME_REQUEST_MAX_BYTES } from "@repo/api/src/types/agent-session-rename";
import {
  AGENT_SESSION_RETIRED_PATCH_KEYS,
  AGENT_SESSION_ROW_FIELD_EDIT,
  AgentSessionPatchField,
} from "@repo/api/src/types/artifact-row-field-edit";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { Priority } from "@repo/api/src/types/common";
import { unguardedGuardMessage } from "@repo/api/src/types/optimistic-write-guard";
import { isArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import { Status, type StatusCode } from "@repo/api/src/types/result";
import { ArtifactType, withDb } from "@repo/database";
import { artifactBulkPriorityService } from "@/app/documents/artifact-bulk-priority-service";
import { singlePriorityReceiptRecorder } from "@/app/documents/single-priority-receipt";
import {
  captureSinglePriorityActivity,
  emitSinglePriorityRefusalAnalytics,
  emitSinglePrioritySideEffects,
  type SinglePrioritySideEffectInput,
} from "@/app/documents/single-priority-side-effects";
import { artifactTagPermissionsForAuth } from "@/app/tags/artifact-tag-projection";
import { unsupportedRowFieldError } from "@/lib/artifact-row-field-refusal";
import { getOrgAdminStatus } from "@/lib/auth/org-admin";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import {
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  badRequestResponse,
  errorResponse,
  type IdRouteParams,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR } from "@/lib/single-artifact-edit-surface";
import { agentSessionsService } from "../service";
import {
  renameForbiddenResponse,
  sessionNotFoundResponse,
} from "../session-mutation-responses";
import {
  groupingFieldsReceiptRecorder,
  sessionFieldsReceiptRecorder,
} from "../session-operation-receipt";
import { sessionRenameService } from "../session-rename-service";
import { sessionWriteService } from "../session-write-service";
import { sanitizedAgentSessionUpdateBodySchema } from "../validators";
import type {
  AgentSessionUpdateRequest,
  AgentSessionUpdateResponse,
} from "../write-contract";
import { firstGuardWithoutItsField } from "./session-update-guards";

export const GET = withAnyAuth<AgentSessionDetail, "/agent-sessions/[id]">(
  async (authContext, _request, params) => {
    const { user } = authContext;
    const { id } = (await params) as Awaited<IdRouteParams["params"]>;
    if (!isUuid(id)) {
      return notFoundResponse("Agent session");
    }
    const session = await agentSessionsService.findSessionDetail({
      id,
      organizationId: user.organizationId,
      tagPermissions: artifactTagPermissionsForAuth(authContext),
    });

    if (!session) {
      return notFoundResponse("Agent session");
    }

    return successResponse(session);
  }
);

export const PATCH = withAnyAuth<
  AgentSessionUpdateResponse,
  "/agent-sessions/[id]"
>(
  withOperationReceipts(
    OperationKind.UpdateFields,
    async (
      { authMethod, user, clerkOrgId, clerkUserId },
      request,
      params,
      receipts
    ) => {
      try {
        const { id } = (await params) as Awaited<IdRouteParams["params"]>;
        const recordFields = sessionFieldsReceiptRecorder(receipts, id);
        const {
          body,
          rawBody,
          errorResponse: parseError,
        } = await parseBody(request, sanitizedAgentSessionUpdateBodySchema, {
          maxBytes: AGENT_SESSION_RENAME_REQUEST_MAX_BYTES,
        });
        const unsupported = unsupportedRowFieldError(
          rawBody,
          {
            ...AGENT_SESSION_ROW_FIELD_EDIT,
            ...AGENT_SESSION_RETIRED_PATCH_KEYS,
          },
          Object.values(AgentSessionPatchField)
        );
        if (unsupported) {
          return statusMutationErrorResponse(unsupported);
        }
        if (parseError) {
          return parseError;
        }

        const {
          name,
          expectedName,
          priority,
          expectedPriority,
          surface,
          ...groupingFields
        } = body;
        const wantsRename = name !== undefined;
        const mixedBodyMessage = refuseMixedBody(body);
        if (mixedBodyMessage) {
          return badRequestResponse(mixedBodyMessage);
        }

        if (priority !== undefined) {
          const refusal = await writeSessionPriority({
            id,
            user,
            authMethod,
            priority,
            expectedPriority,
            surface,
            recordPriority: singlePriorityReceiptRecorder(receipts, id),
          });
          if (refusal) {
            return refusal;
          }
        }

        if (wantsRename) {
          const renamed = await sessionRenameService.rename(
            {
              id,
              organizationId: user.organizationId,
              actorUserId: user.id,
              authMethod,
              actorIsOrgAdmin: (
                await getOrgAdminStatus(clerkOrgId, clerkUserId)
              ).isAdmin,
              name,
              ...(expectedName === undefined ? {} : { expectedName }),
              ...(surface === undefined ? {} : { surface }),
            },
            recordFields
          );
          if (!renamed.ok) {
            return renameRefusalResponse(renamed.error);
          }
        }

        const result = await sessionWriteService.updateSession(
          {
            organizationId: user.organizationId,
            sessionId: id,
            actor: { userId: user.id, authMethod },
            ...(surface === undefined ? {} : { surface }),
            ...groupingFields,
          },
          groupingFieldsReceiptRecorder(recordFields, body)
        );
        if (result.ok) {
          return successResponse(withOperationReceipt(result.value, receipts));
        }
        if (typeof result.error === "object") {
          return statusMutationErrorResponse(result.error);
        }
        if (result.error === Status.NotFound) {
          return sessionNotFoundResponse();
        }
        if (result.error === Status.BadRequest) {
          return badRequestResponse("Unknown project for this organization");
        }
        return errorResponse("Failed to update agent session", result.error);
      } catch (error) {
        return errorResponse("Failed to update agent session", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

const MIXED_BODY_MESSAGE =
  "Send `name` on its own — a rename and a status/project change cannot be applied together";

const MIXED_PRIORITY_BODY_MESSAGE =
  "Send `priority` (with its optional `expectedPriority`) on its own — it cannot be applied together with a rename or a status/project change";

function refuseMixedBody(body: AgentSessionUpdateRequest): string | null {
  const {
    name,
    expectedName,
    priority,
    expectedPriority,
    surface: _surface,
    expectedStatus,
    expectedProjectId,
    ...groupingFields
  } = body;
  const wantsRename = name !== undefined;
  const hasGroupingFields = Object.keys(groupingFields).length > 0;
  if (wantsRename && hasGroupingFields) {
    return MIXED_BODY_MESSAGE;
  }
  const unguardedGuard = firstGuardWithoutItsField({
    name: [name, expectedName],
    status: [body.status, expectedStatus],
    projectId: [body.projectId, expectedProjectId],
  });
  if (unguardedGuard) {
    return unguardedGuardMessage(unguardedGuard);
  }
  if (priority === undefined) {
    return expectedPriority === undefined ? null : MIXED_PRIORITY_BODY_MESSAGE;
  }
  return wantsRename || hasGroupingFields ? MIXED_PRIORITY_BODY_MESSAGE : null;
}

async function writeSessionPriority(input: {
  id: string;
  user: SinglePrioritySideEffectInput["user"];
  authMethod: SinglePrioritySideEffectInput["authMethod"];
  priority: Priority | null;
  expectedPriority: Priority | null | undefined;
  surface: AgentSessionUpdateRequest["surface"];
  recordPriority: RecordWriteInTransaction<{ changed: boolean }> | undefined;
}) {
  if (
    input.surface !== undefined &&
    !isArtifactPriorityEditSurface(input.surface)
  ) {
    return badRequestResponse(ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR);
  }
  const sideEffectInput: Omit<SinglePrioritySideEffectInput, "written"> = {
    user: input.user,
    authMethod: input.authMethod,
    artifactId: input.id,
    artifactType: ArtifactType.SESSION,
    priority: input.priority,
    ...(input.surface === undefined ? {} : { surface: input.surface }),
  };
  const written = await withDb.tx(async (tx) => {
    const result = await artifactBulkPriorityService.updatePriority({
      artifactId: input.id,
      artifactType: ArtifactType.SESSION,
      organizationId: input.user.organizationId,
      priority: input.priority,
      ...(input.expectedPriority === undefined
        ? {}
        : { expectedPriority: input.expectedPriority }),
    });
    if (result.ok) {
      await captureSinglePriorityActivity(tx, {
        ...sideEffectInput,
        written: result.value,
      });
      await input.recordPriority?.(tx, result.value);
    }
    return result;
  });
  if (written.ok) {
    emitSinglePrioritySideEffects({
      ...sideEffectInput,
      written: written.value,
    });
    return null;
  }
  emitSinglePriorityRefusalAnalytics(sideEffectInput, written.error.status);
  if (written.error.status !== Status.NotFound) {
    return statusMutationErrorResponse(written.error);
  }
  return notFoundResponse("Agent session", {
    code: written.error.code,
    ...(written.error.details ? { details: written.error.details } : {}),
  });
}

function renameRefusalResponse(
  error: StatusCode | AgentSessionFieldMutationError
) {
  if (typeof error === "object") {
    return statusMutationErrorResponse(error);
  }
  return error === Status.Forbidden
    ? renameForbiddenResponse()
    : sessionNotFoundResponse();
}
