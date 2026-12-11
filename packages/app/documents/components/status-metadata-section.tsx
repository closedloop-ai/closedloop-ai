"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  ArtifactStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import {
  type DocumentStatusMutationCapability,
  DocumentStatusMutationOperation,
} from "@repo/api/src/types/document-status-mutation";
import { statusOptionsForType } from "@repo/app/documents/components/document-status-select";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import {
  documentStatusFacet,
  documentStatusView,
} from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { StatusMetadataSection as SharedStatusMetadataSection } from "@repo/design-system/components/ui/status-metadata-section";
import type { User } from "@repo/design-system/components/ui/user-select-popover";

export type StatusMetadataSectionProps = {
  artifactId: string;
  documentType: DocumentType;
  status: ArtifactStatus;
  statusMutation?: DocumentStatusMutationCapability;
  assignee: User | null;
  teamMembers: User[];
  onStatusChange: (status: ArtifactStatus) => void;
  onAssigneeChange: (user: User | null) => void;
  className?: string;
  layout?: "horizontal" | "vertical";
};

export function StatusMetadataSection({
  artifactId,
  documentType,
  status,
  statusMutation,
  assignee,
  teamMembers,
  onStatusChange,
  onAssigneeChange,
  className,
  layout = "vertical",
}: Readonly<StatusMetadataSectionProps>) {
  const championStatusAriaLabel = `Status: ${artifactStatusLabel(
    documentStatusFacet(documentType, status)
  )}`;
  const statusControl = ({ id }: { ariaLabel: string; id: string }) => (
    <UniversalArtifactStatus
      ariaLabel={championStatusAriaLabel}
      capability={documentArtifactStatusCapability({
        documentType,
        operation: DocumentStatusMutationOperation.Single,
        rawStatus: status,
        statusMutation,
      })}
      onCommit={(commit) => onStatusChange(commit.to as ArtifactStatus)}
      surface={ArtifactStatusEditSurface.Detail}
      triggerId={id}
      variant={ArtifactStatusVariant.Editor}
      view={documentStatusView(artifactId, documentType, status)}
    />
  );
  return (
    <SharedStatusMetadataSection
      assignee={assignee}
      className={className}
      layout={layout}
      onAssigneeChange={onAssigneeChange}
      onStatusChange={(next) => onStatusChange(next as ArtifactStatus)}
      options={statusOptionsForType(documentType)}
      status={status}
      statusControl={statusControl}
      teamMembers={teamMembers}
    />
  );
}
