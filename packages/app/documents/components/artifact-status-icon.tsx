"use client";

import {
  type ArtifactStatus,
  DocumentStatus,
  IssueStatus,
} from "@repo/api/src/types/document";
import { StatusIcon } from "@repo/design-system/components/ui/status-icon";
import type * as React from "react";
import { DocumentStatusIcon } from "./document-status-icon";
import { IssueStatusIcon } from "./issue-status-icon";

interface ArtifactStatusIconProps extends React.SVGAttributes<SVGSVGElement> {
  status: ArtifactStatus;
  size?: 16 | 20;
}

const ISSUE_STATUSES = new Set<string>(Object.values(IssueStatus));
const DOCUMENT_STATUSES = new Set<string>(Object.values(DocumentStatus));

export function ArtifactStatusIcon({
  status,
  size = 16,
  ...props
}: ArtifactStatusIconProps) {
  if (status === IssueStatus.InReview) {
    return (
      <IssueStatusIcon size={size} status={IssueStatus.InReview} {...props} />
    );
  }
  if (ISSUE_STATUSES.has(status)) {
    return (
      <IssueStatusIcon size={size} status={status as IssueStatus} {...props} />
    );
  }
  if (DOCUMENT_STATUSES.has(status)) {
    return (
      <DocumentStatusIcon
        size={size}
        status={status as DocumentStatus}
        {...props}
      />
    );
  }
  return <StatusIcon size={size} status="decorative" {...props} />;
}
