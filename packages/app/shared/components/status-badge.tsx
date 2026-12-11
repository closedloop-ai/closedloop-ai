"use client";

import type { Priority } from "@closedloop-ai/loops-api/common";
import { DocumentStatus, IssueStatus } from "@closedloop-ai/loops-api/document";
import type { ArtifactStatusVocabulary as ArtifactStatusVocabularyType } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  type ArtifactStatusDisplay,
  resolveStatusLabel,
} from "@repo/api/src/types/artifact-status-display";
import { ArtifactPriority } from "@repo/app/shared/components/artifact-priority/artifact-priority";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { useArtifactStatusDisplay } from "@repo/app/shared/hooks/use-artifact-status-display";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { Badge } from "@repo/design-system/components/ui/badge";
import { cn } from "@repo/design-system/lib/utils";

type StatusBadgeProps = {
  status: string;
  colorMap: Record<string, string>;
  defaultStyle?: string;
  className?: string;
};

export function StatusBadge({
  status,
  colorMap,
  defaultStyle,
  className,
}: Readonly<StatusBadgeProps>) {
  return (
    <Badge
      className={cn(
        "font-medium",
        colorMap[status] ?? defaultStyle ?? colorMap[Object.keys(colorMap)[0]],
        className
      )}
      variant="outline"
    >
      {status}
    </Badge>
  );
}

const COLOR_SUCCESS = "bg-success/10 text-success-foreground border-success/30";
const COLOR_FAILURE =
  "bg-destructive/10 text-destructive border-destructive/30";
const COLOR_PROGRESS = "bg-info/10 text-info-foreground border-info/30";
const COLOR_PENDING = "bg-warning/10 text-warning-foreground border-warning/30";
const COLOR_INACTIVE = "bg-muted text-muted-foreground border-muted";
const COLOR_AI = "bg-ai/10 text-ai-foreground border-ai/30";

const COLOR_UNKNOWN =
  "bg-transparent text-muted-foreground border-dashed border-muted-foreground/40";

export const artifactStatusColors: Record<DocumentStatus, string> = {
  [DocumentStatus.Draft]: "bg-muted text-muted-foreground border-muted",
  [DocumentStatus.InReview]: COLOR_PROGRESS,
  [DocumentStatus.ChangesRequested]: COLOR_PENDING,
  [DocumentStatus.Approved]: COLOR_SUCCESS,
  [DocumentStatus.Executed]: COLOR_SUCCESS,
  [DocumentStatus.Obsolete]: COLOR_INACTIVE,
};

export const artifactStatusLabels = DOCUMENT_STATUS_LABELS;

export function DocumentStatusBadge({
  artifactId,
  status,
}: Readonly<{ artifactId?: string; status: DocumentStatus }>) {
  return (
    <DomainStatusBadge
      artifactId={artifactId}
      colorMap={artifactStatusColors}
      defaultColor={artifactStatusColors[DocumentStatus.Draft]}
      labelMap={artifactStatusLabels}
      status={status}
      vocabulary={ArtifactStatusVocabulary.Document}
    />
  );
}

export const issueStatusColors: Record<IssueStatus, string> = {
  [IssueStatus.Triage]: COLOR_AI,
  [IssueStatus.Backlog]: "bg-muted text-muted-foreground border-muted",
  [IssueStatus.Todo]: COLOR_PENDING,
  [IssueStatus.InProgress]: COLOR_PROGRESS,
  [IssueStatus.InReview]: COLOR_PROGRESS,
  [IssueStatus.Blocked]: COLOR_FAILURE,
  [IssueStatus.Done]: COLOR_SUCCESS,
  [IssueStatus.Canceled]: COLOR_INACTIVE,
};

export const issueStatusLabels = ISSUE_STATUS_LABELS;

export function IssueStatusBadge({
  artifactId,
  status,
}: Readonly<{ artifactId?: string; status: IssueStatus }>) {
  return (
    <DomainStatusBadge
      artifactId={artifactId}
      colorMap={issueStatusColors}
      defaultColor={issueStatusColors[IssueStatus.Backlog]}
      labelMap={issueStatusLabels}
      status={status}
      vocabulary={ArtifactStatusVocabulary.Issue}
    />
  );
}

function DomainStatusBadge({
  artifactId,
  colorMap,
  defaultColor,
  labelMap,
  status,
  vocabulary,
}: Readonly<{
  artifactId?: string;
  colorMap: Readonly<Record<string, string>>;
  defaultColor: string;
  labelMap: Readonly<Record<string, string>>;
  status: string;
  vocabulary: ArtifactStatusVocabularyType;
}>) {
  const unknownStatus = useArtifactStatusDisplay();
  if (artifactId) {
    return (
      <UniversalArtifactStatus
        variant={ArtifactStatusVariant.Badge}
        view={artifactStatusView(artifactId, vocabulary, status)}
      />
    );
  }
  return (
    <Badge
      className={cn(
        "font-medium",
        resolveStatusBadgeColors(colorMap, status, unknownStatus, defaultColor)
      )}
      variant="outline"
    >
      {resolveStatusLabel(labelMap, status, unknownStatus)}
    </Badge>
  );
}

/**
 * Renders `ArtifactPriority`'s `badge` variant. The name stays for the two
 * search-result call sites, whose migration is a later phase of PRD-706.
 */
export function IssuePriorityBadge({
  priority,
}: Readonly<{ priority: Priority }>) {
  return (
    <ArtifactPriority
      priority={priority}
      variant={ArtifactPriorityVariant.Badge}
    />
  );
}

function resolveStatusBadgeColors(
  colors: Readonly<Record<string, string>>,
  status: string,
  unknownStatus: ArtifactStatusDisplay | null,
  fallback: string
): string {
  if (Object.hasOwn(colors, status)) {
    return colors[status];
  }
  return unknownStatus ? COLOR_UNKNOWN : fallback;
}
