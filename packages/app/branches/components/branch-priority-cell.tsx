"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { INLINE_CELL_TRIGGER_CLASSES } from "@repo/app/tags/components/entity-tags-cell";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext } from "react";
import { useBranchesDataSourceOptional } from "../data-source/provider";
import { useUpdateBranchPriority } from "../hooks/use-update-branch-priority";
import type { BranchRow } from "../lib/branch-row";
import { BranchUnavailableValue } from "./branch-unavailable-value";

export function BranchPriorityCell({
  item,
  readOnly,
}: Readonly<{ item: BranchRow; readOnly: boolean }>) {
  if (item.priority === undefined) {
    return <BranchUnavailableValue />;
  }
  return (
    <BranchPriorityValue
      artifactId={item.artifactId ?? item.id}
      priority={item.priority}
      readOnly={readOnly}
      surface={ArtifactStatusEditSurface.InlineCell}
      variant={ArtifactPriorityVariant.Label}
    />
  );
}

export function BranchPriorityValue({
  artifactId,
  priority,
  readOnly = false,
  surface,
  variant,
}: Readonly<{
  artifactId: string;
  priority: Priority | null;
  readOnly?: boolean;
  surface: ArtifactPriorityEditSurface;
  variant: ArtifactPriorityVariant;
}>) {
  const source = useBranchesDataSourceOptional();
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  if (readOnly || !(source?.updatePriority && hasQueryClient)) {
    return <ReadOnlyBranchPriority priority={priority} variant={variant} />;
  }
  return (
    <EditableBranchPriority
      artifactId={artifactId}
      priority={priority}
      surface={surface}
      variant={variant}
    />
  );
}

function ReadOnlyBranchPriority({
  priority,
  variant,
}: Readonly<{ priority: Priority | null; variant: ArtifactPriorityVariant }>) {
  return (
    <ArtifactPriorityEditor
      priority={priority}
      readOnly
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Branch]}
      variant={variant}
    />
  );
}

function EditableBranchPriority({
  artifactId,
  priority,
  surface,
  variant,
}: Readonly<{
  artifactId: string;
  priority: Priority | null;
  surface: ArtifactPriorityEditSurface;
  variant: ArtifactPriorityVariant;
}>) {
  const mutation = useUpdateBranchPriority(surface);
  return (
    <ArtifactPriorityEditor
      className={INLINE_CELL_TRIGGER_CLASSES}
      mutationActivity={
        mutation.isPending && mutation.variables?.artifactId === artifactId
      }
      onSelect={(next) =>
        mutation.mutate({
          artifactId,
          priority: next,
          expectedPriority: priority,
        })
      }
      priority={priority}
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Branch]}
      variant={variant}
    />
  );
}
