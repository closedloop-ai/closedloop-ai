"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { sessionBulkRow } from "@repo/app/agents/lib/session-bulk-row";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SESSIONS_PRIORITY_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { PriorityDropScope } from "@repo/app/shared/components/priority-drop-scope";
import { ArtifactPrioritySurface } from "@repo/app/shared/lib/artifact-priority-ownership";
import type { PriorityDrop } from "@repo/app/shared/lib/priority-group-drop";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { ReactNode } from "react";
import {
  AgentSessionCapability,
  agentSessionSourceSupports,
} from "../../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSourceOptional } from "../../data-source/provider";
import { useUpdateSessionPriority } from "../../hooks/use-update-session-priority";

export function SessionsPriorityDropScope({
  children,
  grouping,
  rowsMovedBy,
}: Readonly<{
  children: (drop: PriorityDrop<SessionTableRow> | undefined) => ReactNode;
  grouping: TableGroupingState;
  rowsMovedBy: (row: SessionTableRow) => readonly SessionTableRow[];
}>) {
  const source = useAgentSessionsDataSourceOptional();
  return (
    <PriorityDropScope<SessionTableRow>
      grouping={grouping}
      host={{
        canDragRow: (row) =>
          row.priority !== undefined &&
          source !== null &&
          agentSessionSourceSupports(
            source,
            row.id,
            AgentSessionCapability.UpdatePriority
          ),
        getArtifactId: (row) => row.id,
        priorityColumnId: SESSIONS_PRIORITY_COLUMN_ID,
        surface: ArtifactPrioritySurface.Session,
        toBulkRow: sessionBulkRow,
        useWrite: useSessionPriorityWrite,
      }}
      rowsMovedBy={rowsMovedBy}
      writable={Boolean(source?.updatePriority)}
    >
      {children}
    </PriorityDropScope>
  );
}

function useSessionPriorityWrite() {
  return useUpdateSessionPriority(ArtifactStatusEditSurface.InlineCell, {
    suppressDefaultErrorToast: true,
  }).mutateAsync;
}
