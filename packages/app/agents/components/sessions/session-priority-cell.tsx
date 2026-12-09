"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { INLINE_CELL_TRIGGER_CLASSES } from "@repo/app/tags/components/entity-tags-cell";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext } from "react";
import {
  AgentSessionCapability,
  agentSessionSourceSupports,
} from "../../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSourceOptional } from "../../data-source/provider";
import { useUpdateSessionPriority } from "../../hooks/use-update-session-priority";

export function SessionPriorityCell({
  row,
}: Readonly<{ row: SessionTableRow }>) {
  if (row.priority === undefined) {
    return <GridEmptyValue />;
  }
  return (
    <SessionPriorityValue
      artifactId={row.id}
      priority={row.priority}
      surface={ArtifactStatusEditSurface.InlineCell}
      variant={ArtifactPriorityVariant.Label}
    />
  );
}

export function SessionPriorityValue({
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
  const source = useAgentSessionsDataSourceOptional();
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  const canWrite =
    source !== null &&
    agentSessionSourceSupports(
      source,
      artifactId,
      AgentSessionCapability.UpdatePriority
    );
  if (readOnly || !(source?.updatePriority && canWrite && hasQueryClient)) {
    return <ReadOnlySessionPriority priority={priority} variant={variant} />;
  }
  return (
    <EditableSessionPriority
      artifactId={artifactId}
      priority={priority}
      surface={surface}
      variant={variant}
    />
  );
}

function ReadOnlySessionPriority({
  priority,
  variant,
}: Readonly<{ priority: Priority | null; variant: ArtifactPriorityVariant }>) {
  return (
    <ArtifactPriorityEditor
      priority={priority}
      readOnly
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Session]}
      variant={variant}
    />
  );
}

function EditableSessionPriority({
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
  const mutation = useUpdateSessionPriority(surface);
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
      support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Session]}
      variant={variant}
    />
  );
}

export function renderSessionPriorityCell(row: SessionTableRow) {
  return <SessionPriorityCell row={row} />;
}
