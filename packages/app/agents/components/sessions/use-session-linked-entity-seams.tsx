"use client";

import type {
  AgentSessionListItem,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import type {
  SessionsSeamCellRenderer,
  SessionTableRow,
} from "@repo/app/agents/lib/session-list-row";
import {
  ArtifactProjectPresentation,
  ArtifactProjectValue,
} from "@repo/app/projects/components/artifact-project-value";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { TicketIcon } from "lucide-react";
import { useMemo } from "react";
import {
  resolveSessionIssueChips,
  SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID,
  type SessionLinkedEntityChip,
} from "../../lib/session-linked-entity-chips";
import { SessionLinkedChipsCell } from "./session-linked-chips-cell";

export function useSessionLinkedEntitySeams({
  getIssueHref,
  itemById,
  rows,
  showLinkedEntityColumns,
}: {
  getIssueHref?: (artifact: SessionLinkedArtifact) => string | null;
  itemById: ReadonlyMap<string, AgentSessionListItem>;
  rows: readonly SessionTableRow[];
  showLinkedEntityColumns: boolean;
}): {
  renderProjects: SessionsSeamCellRenderer | undefined;
  renderIssues: SessionsSeamCellRenderer | undefined;
} {
  const issueChipsByRowId = useMemo(() => {
    const byRowId = new Map<string, readonly SessionLinkedEntityChip[]>();
    if (!showLinkedEntityColumns) {
      return byRowId;
    }
    for (const row of rows) {
      const item = itemById.get(row.id);
      if (!item) {
        continue;
      }
      byRowId.set(row.id, resolveSessionIssueChips(item, getIssueHref));
    }
    return byRowId;
  }, [rows, itemById, showLinkedEntityColumns, getIssueHref]);

  return useMemo(() => {
    if (!showLinkedEntityColumns) {
      return { renderProjects: undefined, renderIssues: undefined };
    }
    return {
      renderIssues: (row, { uncapped }) => {
        const chips = issueChipsByRowId.get(row.id);
        if (!chips || chips.length === 0) {
          return <GridEmptyValue />;
        }
        return (
          <SessionLinkedChipsCell
            chips={chips}
            icon={<TicketIcon aria-hidden />}
            overflowNoun="issue"
            testId={SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID}
            uncapped={uncapped}
          />
        );
      },
      renderProjects: (row, { uncapped }) => {
        const item = itemById.get(row.id);
        if (!item) {
          return <GridEmptyValue />;
        }
        return (
          <ArtifactProjectValue
            artifactId={item.id}
            clearable
            presentation={
              uncapped
                ? ArtifactProjectPresentation.Card
                : ArtifactProjectPresentation.Cell
            }
            projectId={item.project?.id ?? null}
            projectName={item.project?.name ?? null}
          />
        );
      },
    };
  }, [issueChipsByRowId, itemById, showLinkedEntityColumns]);
}
