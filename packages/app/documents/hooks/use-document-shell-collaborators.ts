"use client";

import {
  CollaboratorArtifactType,
  unavailableArtifactCollaborators,
} from "@repo/api/src/types/artifact-collaborators";
import { useArtifactCollaborators } from "@repo/app/shared/hooks/use-artifact-collaborators";

export function useDocumentShellCollaborators(
  documentId: string,
  active: boolean
) {
  const query = useArtifactCollaborators({
    artifactType: CollaboratorArtifactType.Document,
    artifactIds: [documentId],
    enabled: active,
  });
  const entry = query.isError ? undefined : query.data?.get(documentId);
  return {
    ...query,
    collaborators:
      entry?.artifactType === CollaboratorArtifactType.Document
        ? entry.collaborators
        : unavailableArtifactCollaborators(CollaboratorArtifactType.Document),
  };
}
