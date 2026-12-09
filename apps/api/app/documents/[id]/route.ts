import type { ArtifactStatusProvenance } from "@repo/api/src/types/artifact-status-contract";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import type { Document, DocumentDetail } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import type { NextRequest } from "next/server";
import { userAuditActor } from "@/app/audit/audit-emit-service";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";
import {
  emitDocumentCustomFieldValidationAnalytics,
  emitDocumentFieldEditAnalytics,
  emitDocumentLegacyChangeAnalytics,
  emitDocumentRefusalAnalytics,
} from "@/app/documents/document-field-edit-analytics";
import { documentFrozenTemplateService } from "@/app/documents/document-frozen-template-service";
import { dispatchDocumentMutationAudits } from "@/app/documents/document-mutation-side-effects";
import {
  documentService,
  indexDocumentProjection,
} from "@/app/documents/document-service";
import {
  documentStatusMutationPermissionsForAuth,
  withDocumentStatusMutation,
} from "@/app/documents/document-status-mutation-capability";
import { documentStatusMutationService } from "@/app/documents/document-status-mutation-service";
import { githubIssueMutationService } from "@/app/integrations/github/issue-sync/issue-mutation-service";
import { githubNativeProjectMembershipService } from "@/app/integrations/github/issue-sync/native-project-membership-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import {
  type ActivityActor,
  captureArtifactUpdate,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type {
  AuthContext,
  AuthenticatedJsonResponse,
  RouteContext,
} from "@/lib/auth/with-auth";
import { resolveDocumentId, resolveProjectId } from "@/lib/identifier-utils";
import { statusMutationErrorResponse } from "@/lib/mutation-error-response";
import { recordRequestArtifact } from "@/lib/observability/request-span-attribution";
import { customFieldChanges } from "@/lib/operation-receipts/changed-fields";
import {
  type OperationReceiptRecorder,
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  dispatchOwnershipNotification,
  notificationActorKindForAuth,
} from "@/lib/ownership-notifications";
import {
  type FollowOnWriteStep,
  followOnWrite,
  mapRecordedWrite,
  type RecordWriteInTransaction,
} from "@/lib/record-write-in-transaction";
import {
  deleteResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  applyArtifactCustomFieldsInTransaction,
  customFieldsPreflightResponse,
  customFieldWriteErrorResponse,
  mergeCustomFieldsIntoResponse,
} from "../../custom-fields/route-helpers";
import { documentDeleteReceiptWrite } from "../document-delete-receipt";
import {
  changedDocumentFields,
  updateFieldsReceiptWrite,
} from "../document-update-receipt";
import { documentVersionService } from "../document-version-service";
import { updateDocumentValidator } from "../validators";
import {
  parseVersionParam,
  resolveLatestVersionContent,
} from "../version-route-helpers";

export const GET = withAnyAuth<DocumentDetail, "/documents/[id]">(
  async (auth, request, params) => {
    const { user } = auth;
    try {
      const { id } = await params;
      const resolvedId = await resolveDocumentId(id, user.organizationId);
      if (!resolvedId) {
        return notFoundResponse("Artifact");
      }

      const artifact = await documentService.findById(
        resolvedId,
        user.organizationId
      );

      if (!artifact) {
        return notFoundResponse("Artifact");
      }

      recordRequestArtifact(artifact);

      const parsedVersion = parseVersionParam(request);
      if (parsedVersion.ok === false) {
        return parsedVersion.response;
      }
      const { versionParam, versionNumber } = parsedVersion;

      const version = versionNumber
        ? await documentVersionService.getByVersion(resolvedId, versionNumber)
        : await documentVersionService.getLatest(resolvedId);

      if (!version) {
        return notFoundResponse(
          versionParam ? `Artifact version ${versionParam}` : "Artifact version"
        );
      }

      const latestVersionContent = await resolveLatestVersionContent(
        artifact,
        version
      );

      if (!latestVersionContent) {
        return notFoundResponse("Artifact latest version");
      }

      const response = await mergeCustomFieldsIntoResponse(
        withDocumentStatusMutation(
          {
            ...artifact,
            ...latestVersionContent,
            version,
          },
          documentStatusMutationPermissionsForAuth(auth)
        ),
        CustomFieldEntityType.Document,
        user.organizationId
      );

      return successResponse(response);
    } catch (error) {
      return errorResponse("Failed to fetch artifact", error);
    }
  }
);

export const PUT = withAnyAuth<Document, "/documents/[id]">(
  withOperationReceipts(OperationKind.UpdateFields, updateDocumentResponse),
  { requiredScopes: ["write"] }
);

async function updateDocumentResponse(
  { authMethod, user }: AuthContext,
  request: NextRequest,
  params: RouteContext<"/documents/[id]">["params"],
  receipts: OperationReceiptRecorder
): Promise<AuthenticatedJsonResponse<Document>> {
  try {
    const { id } = await params;
    const resolvedId = await resolveDocumentId(id, user.organizationId);
    if (!resolvedId) {
      return notFoundResponse("Artifact");
    }
    if (
      await documentFrozenTemplateService.isFrozenTemplateTarget(
        resolvedId,
        user.organizationId
      )
    ) {
      return notFoundResponse("Artifact");
    }

    const { body, errorResponse: parseError } = await parseBody(
      request,
      updateDocumentValidator
    );
    if (parseError) {
      return parseError;
    }

    const { customFields, surface, ...artifactInput } = body;

    const provenance = createArtifactFieldEditAnalyticsContext({
      organizationId: user.organizationId,
      userId: user.id,
      surface,
      authMethod,
    }).provenance;

    if (artifactInput.projectId) {
      const pId = await resolveProjectId(
        artifactInput.projectId,
        user.organizationId
      );
      if (!pId) {
        return notFoundResponse("Project");
      }
      artifactInput.projectId = pId;
    }

    const existing = await documentService.findById(
      resolvedId,
      user.organizationId
    );
    if (!existing) {
      return notFoundResponse("Artifact");
    }

    recordRequestArtifact(existing);

    const customFieldsPreflight = await customFieldsPreflightResponse(
      customFields,
      resolvedId,
      CustomFieldEntityType.Document,
      user.organizationId
    );
    if (customFieldsPreflight) {
      if (customFieldsPreflight.status === 400) {
        emitDocumentCustomFieldValidationAnalytics({
          organizationId: user.organizationId,
          userId: user.id,
          provenance,
        });
      }
      return customFieldsPreflight;
    }

    const actor = { userId: user.id, authMethod };
    const applyCustomFields: FollowOnWriteStep<string[]> = (deferEffect) =>
      customFields
        ? applyArtifactCustomFieldsInTransaction(
            customFields,
            resolvedId,
            CustomFieldEntityType.Document,
            user.organizationId,
            {
              actor,
              ...(provenance === undefined ? {} : { receipt: { provenance } }),
              ...(deferEffect ? { deferEffect } : {}),
            }
          )
        : Promise.resolve([]);
    const emitCustomFieldRefusal = () =>
      emitDocumentCustomFieldValidationAnalytics({
        organizationId: user.organizationId,
        userId: user.id,
        provenance,
      });

    let update: Awaited<ReturnType<typeof updateDocumentWithReceipt>>;
    try {
      update = await updateDocumentWithReceipt({
        resolvedId,
        organizationId: user.organizationId,
        artifactInput,
        applyCustomFields,
        recordUpdate: receipts.whenRecording<string[]>((tx, changedFields) =>
          receipts.record(
            tx,
            updateFieldsReceiptWrite(resolvedId, changedFields)
          )
        ),
        actor,
        provenance,
      });
    } catch (error) {
      const customFieldsRefusal = customFieldWriteErrorResponse(error);
      if (!customFieldsRefusal) {
        throw error;
      }
      emitCustomFieldRefusal();
      return customFieldsRefusal;
    }
    const updateResult = update.result;
    if (!updateResult.ok) {
      emitDocumentRefusalAnalytics({
        organizationId: user.organizationId,
        userId: user.id,
        provenance,
        requested: artifactInput,
        error: updateResult.error,
      });
      return statusMutationErrorResponse(updateResult.error);
    }
    const { document: artifact, previous, written } = updateResult.value;

    recordRequestArtifact(artifact);

    if (written) {
      scheduleGitHubIssueSync(user.organizationId);
      indexDocumentProjection(artifact, undefined);
    }

    emitDocumentFieldEditAnalytics({
      organizationId: user.organizationId,
      userId: user.id,
      provenance,
      requested: artifactInput,
      previous,
      artifact,
    });
    emitDocumentLegacyChangeAnalytics({
      organizationId: user.organizationId,
      userId: user.id,
      provenance,
      surface,
      authMethod,
      requested: artifactInput,
      previous,
      artifact,
    });

    dispatchDocumentMutationAudits({
      organizationId: user.organizationId,
      userId: user.id,
      artifactInput,
      previous,
      artifact,
    });

    if (artifact.status !== previous.status) {
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: user.organizationId,
        changedArtifactIds: [artifact.id],
      });
    }

    if (artifactInput.assigneeId !== undefined) {
      dispatchOwnershipNotification({
        organizationId: user.organizationId,
        artifactId: artifact.id,
        previousAssigneeId: previous.assigneeId ?? null,
        assigneeId: artifactInput.assigneeId,
        actorId: user.id,
        actorKind: notificationActorKindForAuth(authMethod),
      });
    }

    const customFieldsRefusal = await customFieldRefusalResponse(
      update.customFields.afterCommit,
      emitCustomFieldRefusal,
      user.organizationId,
      Boolean(customFields)
    );
    if (customFieldsRefusal) {
      return customFieldsRefusal;
    }

    return successResponse(withOperationReceipt(artifact, receipts));
  } catch (error) {
    return errorResponse("Failed to update artifact", error);
  }
}

export const DELETE = withAnyAuth<{ deleted: true }, "/documents/[id]">(
  withOperationReceipts(
    OperationKind.Delete,
    async ({ user }, _, params, receipts) => {
      try {
        const { id } = await params;
        const resolvedId = await resolveDocumentId(id, user.organizationId);
        if (!resolvedId) {
          return notFoundResponse("Artifact");
        }
        const deletion = await documentService.delete(
          resolvedId,
          user.organizationId,
          userAuditActor(user.id),
          receipts.whenRecording((tx, { documentId }) =>
            receipts.record(tx, documentDeleteReceiptWrite(documentId))
          )
        );
        if (deletion.refusedFrozenTemplate) {
          return notFoundResponse("Artifact");
        }
        return deleteResponse(receipts.receipt);
      } catch (error) {
        return errorResponse("Failed to delete artifact", error);
      }
    }
  ),
  { requiredScopes: ["delete"] }
);

async function updateDocumentWithReceipt(params: {
  resolvedId: string;
  organizationId: string;
  artifactInput: Parameters<
    typeof documentStatusMutationService.updateDocument
  >[2];
  applyCustomFields: FollowOnWriteStep<string[]>;
  recordUpdate: RecordWriteInTransaction<string[]> | undefined;
  actor: ActivityActor;
  provenance: ArtifactStatusProvenance | undefined;
}) {
  const afterCommit: (() => void)[] = [];
  let documentChanges: string[] = [];
  const customFields = followOnWrite(
    mapRecordedWrite(params.recordUpdate, (movedCustomFieldIds: string[]) => [
      ...documentChanges,
      ...customFieldChanges(movedCustomFieldIds),
    ]),
    params.applyCustomFields
  );
  const result = await withDb.tx(async (tx) => {
    const written = await documentStatusMutationService.updateDocument(
      params.resolvedId,
      params.organizationId,
      params.artifactInput,
      params.actor.userId
    );
    if (!written.ok) {
      return written;
    }
    const { document: artifact, previous } = written.value;
    if (written.value.written) {
      await githubIssueMutationService.enqueue(
        params.organizationId,
        artifact.id,
        params.actor.userId
      );
      if (previous.projectId !== artifact.projectId) {
        await githubNativeProjectMembershipService.enqueue(
          params.organizationId,
          params.actor.userId,
          artifact.id
        );
      }
    }
    await captureArtifactUpdate({
      tx,
      organizationId: params.organizationId,
      artifactId: artifact.id,
      actor: params.actor,
      before: {
        status: previous.status,
        assigneeId: previous.assigneeId,
        approverId: previous.approverId,
        priority: previous.priority,
        title: previous.title,
        dueDate: previous.dueDate ?? null,
        projectId: previous.projectId,
      },
      after: {
        status: artifact.status,
        assigneeId: artifact.assigneeId,
        approverId: artifact.approverId,
        priority: artifact.priority,
        title: artifact.title,
        dueDate: artifact.dueDate ?? null,
        projectId: artifact.projectId,
      },
      ...(params.provenance === undefined
        ? {}
        : { provenance: params.provenance }),
    });
    documentChanges = written.value.written
      ? changedDocumentFields(params.artifactInput, previous, artifact)
      : [];
    await customFields.inTransaction(tx, (effect) => afterCommit.push(effect));
    return written;
  });
  for (const effect of afterCommit) {
    effect();
  }
  return { result, customFields };
}

async function customFieldRefusalResponse(
  write: () => Promise<unknown>,
  onRefused: () => void,
  organizationId: string,
  hasCustomFields: boolean
) {
  let refusal: ReturnType<typeof customFieldWriteErrorResponse> = null;
  try {
    await write();
  } catch (error) {
    refusal = customFieldWriteErrorResponse(error);
    if (!refusal) {
      throw error;
    }
    onRefused();
  }
  if (hasCustomFields) {
    scheduleGitHubIssueSync(organizationId);
  }
  return refusal;
}
