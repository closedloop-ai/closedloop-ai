import {
  type DocumentVersion,
  isValidVersionNumber,
} from "@repo/api/src/types/document-version";
import { documentService } from "@/app/documents/document-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveDocumentId } from "@/lib/identifier-utils";
import { isUuid } from "@/lib/is-uuid";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { documentVersionService } from "../../../document-version-service";

export const GET = withAnyAuth<
  DocumentVersion,
  "/documents/[id]/versions/[versionRef]"
>(async ({ user }, _, params) => {
  try {
    const { id, versionRef } = await params;
    const resolvedId = await resolveDocumentId(id, user.organizationId);
    if (!resolvedId) {
      return notFoundResponse("Artifact");
    }

    const artifact = await documentService.findByIdSimple(
      resolvedId,
      user.organizationId
    );
    if (!artifact) {
      return notFoundResponse("Artifact");
    }

    const lookup = resolveVersionLookup(versionRef, user.organizationId);
    if (lookup === null) {
      return badRequestResponse(
        "Version reference must be a positive version number or a version id"
      );
    }

    const version = await lookup(resolvedId);
    if (!version) {
      return notFoundResponse(`Artifact version ${versionRef}`);
    }

    return successResponse(version);
  } catch (error) {
    return errorResponse("Failed to fetch artifact version", error);
  }
});

const VERSION_NUMBER_PATTERN = /^\d+$/;

function resolveVersionLookup(
  versionRef: string,
  organizationId: string
): ((documentId: string) => Promise<DocumentVersion | null>) | null {
  if (VERSION_NUMBER_PATTERN.test(versionRef)) {
    const versionNumber = Number(versionRef);
    if (!isValidVersionNumber(versionNumber)) {
      return null;
    }
    return (documentId) =>
      documentVersionService.getByVersion(documentId, versionNumber);
  }

  if (!isUuid(versionRef)) {
    return null;
  }

  return (documentId) =>
    documentVersionService.getByVersionId(
      documentId,
      organizationId,
      versionRef
    );
}
