"use client";

import type {
  ArtifactStatus,
  DocumentStatus,
} from "@repo/api/src/types/document";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { ArtifactStatusIcon } from "@repo/app/documents/components/artifact-status-icon";
import { DocumentStatusIcon } from "@repo/app/documents/components/document-status-icon";
import { IssueStatusIcon } from "@repo/app/documents/components/issue-status-icon";
import {
  GroupByMode,
  type GroupSectionDescriptor,
} from "@repo/app/documents/lib/group-by";
import { AssigneeAvatar } from "@repo/app/shared/components/assignee-avatar";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import { CircleDashedIcon, CircleHelpIcon } from "lucide-react";
import type { ReactNode } from "react";

const DOCUMENT_TYPES = new Set<string>([
  DocumentType.Doc,
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Template,
]);

export function sectionIcon(descriptor: GroupSectionDescriptor): ReactNode {
  if (descriptor.mode === GroupByMode.Status) {
    if (!descriptor.status) {
      return <CircleHelpIcon className="h-4 w-4 text-muted-foreground" />;
    }
    const { status, artifactType } = descriptor;
    if (status === IssueStatus.InReview) {
      return <IssueStatusIcon size={16} status={IssueStatus.InReview} />;
    }
    if (artifactType === DocumentType.Feature) {
      return <IssueStatusIcon size={16} status={status as IssueStatus} />;
    }
    if (artifactType && DOCUMENT_TYPES.has(artifactType)) {
      return <DocumentStatusIcon size={16} status={status as DocumentStatus} />;
    }
    return <ArtifactStatusIcon size={16} status={status as ArtifactStatus} />;
  }
  if (descriptor.mode === GroupByMode.Priority) {
    if (descriptor.isUnknownPriority) {
      return <CircleHelpIcon className="h-4 w-4 text-muted-foreground" />;
    }
    if (descriptor.priority) {
      return <PriorityIcon priority={descriptor.priority} size={16} />;
    }
    return <CircleDashedIcon className="h-4 w-4 text-muted-foreground" />;
  }
  return (
    <AssigneeAvatar
      assignee={descriptor.assignee ?? null}
      className="size-4"
      decorative
      disableLink
      disableTooltip={!descriptor.assignee}
    />
  );
}
