"use client";

import type { ArtifactStatus } from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { documentStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import type { ReactNode } from "react";

export function useKanbanArtifactStatus(
  artifact: DocumentRowData,
  laneStatuses?: readonly ArtifactStatus[]
): Readonly<{
  draggableOptions: Readonly<{ disabled?: boolean }>;
  statusContent: ReactNode;
}> {
  const capability = documentArtifactStatusCapability({
    documentType: artifact.type,
    operation: DocumentStatusMutationOperation.Single,
    rawStatus: documentRowStatusEvidence(artifact),
    statusMutation: artifact.statusMutation,
  });
  const statusContent = laneStatesCardStatus(laneStatuses) ? null : (
    <UniversalArtifactStatus
      variant={ArtifactStatusVariant.Display}
      view={documentStatusView(
        artifact.id,
        artifact.type,
        documentRowStatusEvidence(artifact)
      )}
    />
  );
  return {
    draggableOptions: { disabled: !capability.editable },
    statusContent,
  };
}

function laneStatesCardStatus(
  laneStatuses: readonly ArtifactStatus[] | undefined
): boolean {
  return laneStatuses?.length === 1;
}
