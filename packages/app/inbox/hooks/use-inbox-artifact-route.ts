"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { useDocument } from "../../documents/hooks/use-documents";
import { getDocumentRoute } from "../../documents/lib/document-navigation";
import {
  getBranchRoute,
  getSessionRoute,
} from "../../shared/lib/artifact-detail-routes";

export function useInboxArtifactRoute(id: string, type: ArtifactType) {
  const isDocument = type === ArtifactType.Document;
  const document = useDocument(isDocument ? id : null, undefined, {
    enabled: isDocument,
  }).data;
  return artifactRoute(id, type, document);
}

function artifactRoute(
  id: string,
  type: ArtifactType,
  document: Parameters<typeof getDocumentRoute>[0] | undefined
): string | null {
  switch (type) {
    case ArtifactType.Document:
      return document ? getDocumentRoute(document) : null;
    case ArtifactType.Branch:
      return getBranchRoute(id);
    case ArtifactType.Session:
      return getSessionRoute(id);
    default:
      return null;
  }
}
