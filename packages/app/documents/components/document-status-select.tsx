"use client";

import {
  DOCUMENT_STATUS_OPTIONS,
  type DocumentStatus,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
  type IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentStatusIcon } from "@repo/app/documents/components/document-status-icon";
import { IssueStatusIcon } from "@repo/app/documents/components/issue-status-icon";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";

export function statusOptionsForType(documentType: DocumentType) {
  if (documentType === DocumentType.Feature) {
    return ISSUE_STATUS_OPTIONS.map((statusOption) => ({
      value: statusOption,
      label: ISSUE_STATUS_LABELS[statusOption] ?? statusOption,
      icon: <IssueStatusIcon size={16} status={statusOption as IssueStatus} />,
    }));
  }
  return DOCUMENT_STATUS_OPTIONS.map((statusOption) => ({
    value: statusOption,
    label: DOCUMENT_STATUS_LABELS[statusOption] ?? statusOption,
    icon: (
      <DocumentStatusIcon size={16} status={statusOption as DocumentStatus} />
    ),
  }));
}
