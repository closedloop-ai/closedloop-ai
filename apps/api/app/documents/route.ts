import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import {
  buildDocumentListContinuationHeaders,
  type CreateDocumentRequestBody,
  type CreateDocumentResponse,
  type Document,
  type DocumentListPage,
  type DocumentWithProject,
  SourceLinkedPlanOutcome,
  SourceLinkedPlanPolicy,
} from "@repo/api/src/types/document";
import type {
  ListPage,
  ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import { documentListService } from "@/app/documents/document-list-service";
import {
  readListViewerCanPlace,
  withViewerCanPlace,
} from "@/app/documents/document-list-viewer-placement";
import {
  documentService,
  type RecordCreatedArtifact,
} from "@/app/documents/document-service";
import { sourceLinkedPlanService } from "@/app/documents/source-linked-plan-service";
import { captureArtifactCreation } from "@/lib/artifact-activity-capture";
import { resolveArtifactSectionOrdering } from "@/lib/artifact-section-ordering";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  resolveArtifactIdentifier,
  resolveProjectId,
} from "@/lib/identifier-utils";
import { recordRequestArtifact } from "@/lib/observability/request-span-attribution";
import {
  type OperationReceiptRecorder,
  withOperationReceipt,
  withOperationReceipts,
} from "@/lib/operation-receipts/operation-receipt-recorder";
import { notificationActorKindForAuth } from "@/lib/ownership-notifications";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { captureCommittedArtifactCreate } from "./create-document-analytics";
import {
  mapCreateDocumentFailure,
  mapSourceLinkedPlanCreateFailure,
  parseCreateDocumentBody,
  shapeCreateDocumentResponse,
  shapeSourceLinkedPlanCreateResponse,
} from "./create-document-route-helpers";
import {
  DOCUMENT_LIST_PAGE_MODE_PARAM,
  respondDocumentListKeyset,
} from "./document-list-keyset-route";
import { legacyCustomFieldSort } from "./document-list-legacy-request";
import type { DocumentListQueryOptions } from "./document-list-options";
import {
  withResolvedDateWindow,
  withResolvedGrouping,
  withResolvedSort,
} from "./document-list-query";
import { readDocumentListQueryParams } from "./document-list-repeated-params";
import type { DocumentListArrayPage } from "./document-list-service";
import { findDocumentsQueryValidator } from "./document-list-validators";
import {
  documentStatusMutationPermissionsForAuth,
  withListStatusMutationPermissions,
} from "./document-status-mutation-capability";

export const GET = withAnyAuth<
  | DocumentWithProject[]
  | DocumentListPage
  | ListPage<DocumentWithProject>
  | ListPageGroups,
  "/documents"
>(async (auth, request) => {
  const { user } = auth;
  try {
    const searchParams = request.nextUrl.searchParams;
    const statusPermissions = documentStatusMutationPermissionsForAuth(auth);

    if (searchParams.has(DOCUMENT_LIST_PAGE_MODE_PARAM)) {
      return await respondDocumentListKeyset(
        user,
        searchParams,
        statusPermissions,
        () => readListViewerCanPlace(auth)
      );
    }

    const parseResult = findDocumentsQueryValidator.safeParse(
      readDocumentListQueryParams(searchParams)
    );

    if (!parseResult.success) {
      return badRequestResponse(
        `Invalid query parameters: ${parseResult.error.message}`
      );
    }

    const { projectId, includeTotal, ...restQuery } = parseResult.data;
    let resolvedProjectId: string | undefined;
    if (projectId) {
      const pId = await resolveProjectId(projectId, user.organizationId);
      if (!pId) {
        return notFoundResponse("Project");
      }
      resolvedProjectId = pId;
    }

    const {
      customFieldSortId,
      customFieldSortDir,
      customFieldFilters,
      ...listQuery
    } = restQuery;
    const resolved = withResolvedGrouping(
      withResolvedSort(withResolvedDateWindow(listQuery))
    );
    const sectionOrdering = requiresSectionOrdering(resolved)
      ? await resolveArtifactSectionOrdering({
          clerkUserId: user.clerkId,
          userId: user.id,
        })
      : undefined;
    const findOptions: DocumentListQueryOptions = {
      organizationId: user.organizationId,
      projectId: resolvedProjectId,
      sectionOrdering,
      viewerUserId: user.id,
      ...resolved,
      ...(customFieldFilters ? { customFieldFilters } : {}),
      customFieldSort: legacyCustomFieldSort(
        customFieldSortId,
        customFieldSortDir
      ),
    };

    if (includeTotal) {
      const paged =
        await documentListService.findPageWithCustomFields(findOptions);
      if (!paged.ok) {
        return badRequestResponse(paged.error);
      }
      const page = withListStatusMutationPermissions(
        paged.value,
        statusPermissions
      );
      return successResponse({
        ...page,
        items: await withViewerCanPlace(page.items, () =>
          readListViewerCanPlace(auth)
        ),
      });
    }
    const result =
      await documentListService.findArrayWithContinuation(findOptions);
    if (!result.ok) {
      return badRequestResponse(result.error);
    }
    const listed = withListStatusMutationPermissions(
      result.value,
      statusPermissions
    );
    return arrayResponse({
      ...listed,
      items: await withViewerCanPlace(listed.items, () =>
        readListViewerCanPlace(auth)
      ),
    });
  } catch (error) {
    return errorResponse("Failed to fetch documents", error);
  }
});

export const POST = withAnyAuth<CreateDocumentResponse, "/documents">(
  withOperationReceipts(
    OperationKind.Create,
    async (auth, request, _params, receipts) => {
      try {
        const { body, errorResponse: parseError } =
          await parseCreateDocumentBody(request);
        if (parseError) {
          return parseError;
        }

        return await (body.sourceLinkedPlanPolicy ===
        SourceLinkedPlanPolicy.ReuseOrCreate
          ? handleSourceLinkedPlanCreate(auth, body, receipts)
          : handleNormalDocumentCreate(auth, body, receipts));
      } catch (error) {
        return errorResponse("Failed to create document", error);
      }
    }
  ),
  { requiredScopes: ["write"] }
);

function arrayResponse(page: DocumentListArrayPage) {
  return successResponse<DocumentWithProject[] | DocumentListPage>(page.items, {
    headers: buildDocumentListContinuationHeaders(page.continuation),
  });
}

async function handleSourceLinkedPlanCreate(
  auth: CreateDocumentRouteAuth,
  body: CreateDocumentRequestBody,
  receipts: OperationReceiptRecorder
) {
  const { inlineImages: _inlineImages, ...createDocumentBody } = body;
  if (!(createDocumentBody.projectId && createDocumentBody.sourceId)) {
    return badRequestResponse(
      "Invalid source-linked implementation plan create request"
    );
  }

  const resolvedSourceId = await resolveArtifactIdentifier(
    createDocumentBody.sourceId,
    auth.user.organizationId
  );
  if (!resolvedSourceId) {
    return notFoundResponse("Source artifact");
  }

  const result = await sourceLinkedPlanService.createOrReuse(
    auth.user.organizationId,
    auth.user.id,
    {
      ...createDocumentBody,
      projectId: createDocumentBody.projectId,
      sourceId: resolvedSourceId,
      sourceLinkedPlanPolicy: SourceLinkedPlanPolicy.ReuseOrCreate,
    },
    creationReceipt(auth, receipts),
    receipts.whenRecording((tx, reused) =>
      receipts.record(tx, {
        operationKind: OperationKind.Create,
        outcome: OperationReceiptOutcome.NoOp,
        targetArtifactId: reused.id,
      })
    ),
    notificationActorKindForAuth(auth.authMethod)
  );
  if (!result.ok) {
    return mapSourceLinkedPlanCreateFailure(result.error);
  }

  if (
    result.value.sourceLinkedPlanResult.outcome ===
    SourceLinkedPlanOutcome.Created
  ) {
    recordCreatedDocument(result.value.document, auth);
  } else {
    recordRequestArtifact(result.value.document);
  }
  return successResponse(
    withOperationReceipt(
      shapeSourceLinkedPlanCreateResponse(result.value),
      receipts
    )
  );
}

async function handleNormalDocumentCreate(
  auth: CreateDocumentRouteAuth,
  body: CreateDocumentRequestBody,
  receipts: OperationReceiptRecorder
) {
  const { inlineImages = [], ...createDocumentBody } = body;
  const resolvedProjectId = await resolveCreateProjectId(auth, body);
  if (resolvedProjectId instanceof Response) {
    return resolvedProjectId;
  }
  const resolvedSourceId = await resolveCreateSourceId(auth, body);
  if (resolvedSourceId instanceof Response) {
    return resolvedSourceId;
  }

  const createInput = {
    ...createDocumentBody,
    projectId: resolvedProjectId,
    sourceId: resolvedSourceId,
  };
  const hasInlineImages = inlineImages.length > 0;
  const recordCreated = creationReceipt(auth, receipts);

  if (hasInlineImages) {
    const result = await documentService.createWithInlineImages(
      auth.user.organizationId,
      auth.user.id,
      createInput,
      inlineImages,
      recordCreated,
      notificationActorKindForAuth(auth.authMethod)
    );
    if (!result.ok) {
      return mapCreateDocumentFailure(result.error);
    }
    recordCreatedDocument(result.value.document, auth);
    return successResponse(
      withOperationReceipt(
        shapeCreateDocumentResponse(result.value.document, result.value),
        receipts
      )
    );
  }

  const document = await documentService.create(
    auth.user.organizationId,
    auth.user.id,
    createInput,
    recordCreated,
    undefined,
    notificationActorKindForAuth(auth.authMethod)
  );
  if (!document) {
    return badRequestResponse("Failed to create document");
  }

  recordCreatedDocument(document, auth);
  return successResponse(withOperationReceipt(document, receipts));
}

async function resolveCreateProjectId(
  auth: CreateDocumentRouteAuth,
  body: CreateDocumentRequestBody
) {
  if (!body.projectId) {
    return undefined;
  }
  const projectId = await resolveProjectId(
    body.projectId,
    auth.user.organizationId
  );
  return projectId ?? notFoundResponse("Project");
}

async function resolveCreateSourceId(
  auth: CreateDocumentRouteAuth,
  body: CreateDocumentRequestBody
) {
  if (!body.sourceId) {
    return undefined;
  }
  const sourceId = await resolveArtifactIdentifier(
    body.sourceId,
    auth.user.organizationId
  );
  return sourceId ?? notFoundResponse("Source artifact");
}

function recordCreatedDocument(
  document: Document,
  auth: CreateDocumentRouteAuth
): void {
  recordRequestArtifact(document);
  captureCommittedArtifactCreate(document, auth.user.id, auth.authMethod);
}

type CreateDocumentRouteAuth = Pick<
  AuthContext,
  "authMethod" | "clerkUserId" | "user"
>;

function creationReceipt(
  auth: CreateDocumentRouteAuth,
  receipts: OperationReceiptRecorder
): RecordCreatedArtifact {
  const recordReceipt = receipts.whenRecording<Document>((tx, created) =>
    receipts.record(tx, {
      operationKind: OperationKind.Create,
      outcome: OperationReceiptOutcome.Committed,
      targetArtifactId: created.id,
      createdArtifactId: created.id,
      versionNumber: 1,
    })
  );
  return async (tx, created) => {
    await captureArtifactCreation({
      tx,
      organizationId: auth.user.organizationId,
      artifactId: created.id,
      actor: { userId: auth.user.id, authMethod: auth.authMethod },
      after: { status: created.status, title: created.title },
    });
    await recordReceipt?.(tx, created);
  };
}

function requiresSectionOrdering(resolved: { groupBy?: unknown }): boolean {
  return resolved.groupBy !== undefined;
}
