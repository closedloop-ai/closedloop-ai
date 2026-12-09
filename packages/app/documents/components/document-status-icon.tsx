"use client";

import { LEGACY_UNKNOWN_STATUS_ICON_LABEL } from "@repo/api/src/types/artifact-status-display";
import { DocumentStatus } from "@repo/api/src/types/document";
import { useArtifactStatusDisplay } from "@repo/app/shared/hooks/use-artifact-status-display";
import { DOCUMENT_STATUS_LABELS } from "@repo/app/shared/lib/artifact-status-labels";
import {
  type StatusAppearance,
  StatusAppearanceIcon,
} from "@repo/design-system/components/ui/status-icon-primitives";
import type * as React from "react";

interface DocumentStatusIconProps extends React.SVGAttributes<SVGSVGElement> {
  status: DocumentStatus;
  size?: 16 | 20;
}

const DOCUMENT_STATUS_APPEARANCE: Record<
  DocumentStatus,
  Exclude<StatusAppearance, "blank-ring">
> = {
  [DocumentStatus.Draft]: "empty-ring",
  [DocumentStatus.InReview]: "half-ring",
  [DocumentStatus.ChangesRequested]: "warning-exclamation",
  [DocumentStatus.Approved]: "full-ring",
  [DocumentStatus.Executed]: "success-check",
  [DocumentStatus.Obsolete]: "foreground-x",
};

export function DocumentStatusIcon({
  status,
  size = 16,
  ...props
}: DocumentStatusIconProps) {
  const knownStatus = hasDocumentStatusAppearance(status);
  const unknownStatus = useArtifactStatusDisplay();
  const unknownLabel =
    unknownStatus?.accessibleName ?? LEGACY_UNKNOWN_STATUS_ICON_LABEL;

  return (
    <StatusAppearanceIcon
      appearance={
        knownStatus ? DOCUMENT_STATUS_APPEARANCE[status] : "blank-ring"
      }
      label={knownStatus ? DOCUMENT_STATUS_LABELS[status] : unknownLabel}
      size={size}
      {...props}
    />
  );
}

function hasDocumentStatusAppearance(
  status: DocumentStatus
): status is DocumentStatus {
  return Object.hasOwn(DOCUMENT_STATUS_APPEARANCE, status);
}
