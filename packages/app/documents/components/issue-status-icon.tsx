"use client";

import { LEGACY_UNKNOWN_STATUS_ICON_LABEL } from "@repo/api/src/types/artifact-status-display";
import { IssueStatus } from "@repo/api/src/types/document";
import { useArtifactStatusDisplay } from "@repo/app/shared/hooks/use-artifact-status-display";
import { ISSUE_STATUS_LABELS } from "@repo/app/shared/lib/artifact-status-labels";
import {
  type StatusAppearance,
  StatusAppearanceIcon,
} from "@repo/design-system/components/ui/status-icon-primitives";
import type * as React from "react";

interface IssueStatusIconProps extends React.SVGAttributes<SVGSVGElement> {
  status: IssueStatus;
  size?: 16 | 20;
}

const ISSUE_STATUS_APPEARANCE: Record<
  IssueStatus,
  Exclude<StatusAppearance, "blank-ring">
> = {
  [IssueStatus.Triage]: "ai-swap",
  [IssueStatus.Backlog]: "dashed-ring",
  [IssueStatus.Todo]: "empty-ring",
  [IssueStatus.InProgress]: "half-ring",
  [IssueStatus.InReview]: "three-quarter-ring",
  [IssueStatus.Blocked]: "warning-exclamation",
  [IssueStatus.Done]: "success-check",
  [IssueStatus.Canceled]: "foreground-x",
};

export function IssueStatusIcon({
  status,
  size = 16,
  ...props
}: IssueStatusIconProps) {
  const knownStatus = hasIssueStatusAppearance(status);
  const unknownStatus = useArtifactStatusDisplay();
  const unknownLabel =
    unknownStatus?.accessibleName ?? LEGACY_UNKNOWN_STATUS_ICON_LABEL;

  return (
    <StatusAppearanceIcon
      appearance={knownStatus ? ISSUE_STATUS_APPEARANCE[status] : "blank-ring"}
      label={knownStatus ? ISSUE_STATUS_LABELS[status] : unknownLabel}
      size={size}
      {...props}
    />
  );
}

function hasIssueStatusAppearance(status: IssueStatus): status is IssueStatus {
  return Object.hasOwn(ISSUE_STATUS_APPEARANCE, status);
}
