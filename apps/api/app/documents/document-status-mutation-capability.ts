import { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  type DocumentDetail,
  type DocumentWithProject,
  statusOptionsForSubtype,
} from "@repo/api/src/types/document";
import {
  type DocumentStatusMutationCapability,
  DocumentStatusMutationOperation,
  type DocumentStatusMutationPermissions,
} from "@repo/api/src/types/document-status-mutation";
import { hasApiKeyScopes } from "@/lib/auth/api-key-scopes";
import type { AuthContext } from "@/lib/auth/with-auth";

export const DOCUMENT_STATUS_MUTATION_REQUIRED_SCOPES: Record<
  DocumentStatusMutationOperation,
  readonly ApiKeyScope[]
> = {
  [DocumentStatusMutationOperation.Single]: [ApiKeyScope.Write],
  [DocumentStatusMutationOperation.Bulk]: [ApiKeyScope.Write],
};

export function withDocumentStatusMutation<
  T extends Omit<DocumentDetail, "statusMutation">,
>(
  document: T,
  permissions?: DocumentStatusMutationPermissions
): T & { statusMutation: DocumentStatusMutationCapability } {
  return {
    ...document,
    statusMutation: buildDocumentStatusMutation(document.type, permissions),
  };
}

export function buildDocumentStatusMutation(
  subtype: string | null | undefined,
  permissions?: DocumentStatusMutationPermissions
): DocumentStatusMutationCapability {
  return {
    allowedStatuses: [...statusOptionsForSubtype(subtype)],
    expectedStatusField: "expectedStatus" as const,
    expectedStatusByIdField: "expectedStatusById" as const,
    ...(permissions ? { permissions } : {}),
  };
}

export function documentStatusMutationPermissionsForAuth(
  context: AuthContext
): DocumentStatusMutationPermissions {
  return {
    [DocumentStatusMutationOperation.Single]: hasApiKeyScopes(context, [
      ...DOCUMENT_STATUS_MUTATION_REQUIRED_SCOPES[
        DocumentStatusMutationOperation.Single
      ],
    ]),
    [DocumentStatusMutationOperation.Bulk]: hasApiKeyScopes(context, [
      ...DOCUMENT_STATUS_MUTATION_REQUIRED_SCOPES[
        DocumentStatusMutationOperation.Bulk
      ],
    ]),
  };
}

export function withListStatusMutationPermissions<
  Page extends { items: DocumentWithProject[] },
>(page: Page, permissions: DocumentStatusMutationPermissions): Page {
  return {
    ...page,
    items: page.items.map((row) => ({
      ...row,
      statusMutation: buildDocumentStatusMutation(row.type, permissions),
    })),
  };
}
