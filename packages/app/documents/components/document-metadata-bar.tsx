"use client";

import type { Priority } from "@repo/api/src/types/common";
import type { DocumentType } from "@repo/api/src/types/document";
import type { DocumentStatusMutationCapability } from "@repo/api/src/types/document-status-mutation";
import { priorityTriggerLabel } from "@repo/app/documents/components/artifact-field-menus";
import { AttachFilesButton } from "@repo/app/documents/components/attach-files-button";
import { StatusMetadataSection } from "@repo/app/documents/components/status-metadata-section";
import type { useDocumentMetadata } from "@repo/app/documents/hooks/use-document-metadata";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { usePriorityOptions } from "@repo/app/shared/hooks/use-priority-options";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { MetadataPanel } from "@repo/design-system/components/ui/metadata-panel";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import type { ReactNode } from "react";

export type DocumentMetadataBarView = Pick<
  ReturnType<typeof useDocumentMetadata>,
  | "assignee"
  | "handleAssigneeChange"
  | "handlePriorityChange"
  | "handleStatusChange"
  | "priority"
  | "status"
  | "teamMembers"
> & { statusMutation?: DocumentStatusMutationCapability };

export type DocumentMetadataBarProps = {
  documentId: string;
  documentType: DocumentType;
  metadata: DocumentMetadataBarView;
  leading?: ReactNode;
  children?: ReactNode;
  className?: string;
  onFileSelected?: (file: File) => void;
};

export function DocumentMetadataBar({
  documentId,
  documentType,
  metadata,
  leading,
  children,
  className,
  onFileSelected,
}: Readonly<DocumentMetadataBarProps>) {
  const priority = metadata.priority ?? null;
  const priorityOptions = usePriorityOptions();

  return (
    <MetadataPanel className={className} variant="bar">
      {leading}
      <StatusMetadataSection
        artifactId={documentId}
        assignee={metadata.assignee}
        documentType={documentType}
        layout="horizontal"
        onAssigneeChange={metadata.handleAssigneeChange}
        onStatusChange={metadata.handleStatusChange}
        status={metadata.status}
        statusMutation={metadata.statusMutation}
        teamMembers={metadata.teamMembers}
      />
      <Select
        onValueChange={(v) => metadata.handlePriorityChange(v as Priority)}
        value={priority ?? ""}
      >
        <SelectTrigger
          aria-label={priorityTriggerLabel(priority)}
          className="min-w-0 justify-start gap-1 *:last:hidden"
          size="sm"
        >
          <SelectValue
            placeholder={
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true">
                  <GridEmptyValue />
                </span>
                {NO_PRIORITY_LABEL}
              </span>
            }
          >
            {priority ? (
              <span className="inline-flex items-center gap-1.5">
                <PriorityIcon priority={priority} />
                {PRIORITY_LABELS[priority]}
              </span>
            ) : null}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {priorityOptions.map((value) => (
            <SelectItem key={value} value={value}>
              <span className="inline-flex items-center gap-1.5">
                <PriorityIcon priority={value} />
                {PRIORITY_LABELS[value]}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {children}
      <AttachFilesButton
        documentId={documentId}
        onFileSelected={onFileSelected}
      />
    </MetadataPanel>
  );
}
