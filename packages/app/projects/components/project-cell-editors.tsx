"use client";

import type { Priority } from "@repo/api/src/types/common";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import {
  ProjectDueDateValue,
  ProjectOwnerValue,
} from "@repo/app/projects/components/projects-table";
import { PROJECT_SUMMARY_COLUMN_LABELS } from "@repo/app/projects/lib/project-summary-columns";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { DatePickerPopover } from "@repo/design-system/components/ui/date-picker-popover";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { UserSelectPopover } from "@repo/design-system/components/ui/user-select-popover";

const PROJECT_PRIORITY_SUPPORT =
  ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Project];

export function ProjectPriorityEditorCell({
  onUpdatePriority,
  row,
}: {
  onUpdatePriority: (projectId: string, priority: Priority | null) => void;
  row: ProjectSummaryRow;
}) {
  return (
    <ArtifactPriorityEditor
      onSelect={(priority) => onUpdatePriority(row.id, priority)}
      priority={row.priority}
      support={PROJECT_PRIORITY_SUPPORT}
      variant={ArtifactPriorityVariant.Label}
    />
  );
}

export function ProjectOwnerEditorCell({
  onUpdateAssignee,
  row,
  users,
}: {
  onUpdateAssignee: (projectId: string, assigneeId: string | null) => void;
  row: ProjectSummaryRow;
  users: User[];
}) {
  const ownerName = row.owner?.name;
  return (
    <UserSelectPopover
      onSelect={(user) => onUpdateAssignee(row.id, user?.id ?? null)}
      trigger={
        <button
          aria-label={
            ownerName
              ? `${PROJECT_SUMMARY_COLUMN_LABELS.owner}: ${ownerName}`
              : PROJECT_SUMMARY_COLUMN_LABELS.owner
          }
          className="flex h-full w-full min-w-0 items-center rounded-sm text-left hover:bg-muted/50"
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          <ProjectOwnerValue row={row} />
        </button>
      }
      users={users}
      value={
        row.owner?.id
          ? {
              avatarUrl: row.owner.avatarUrl,
              id: row.owner.id,
              name: row.owner.name,
            }
          : null
      }
    />
  );
}

export function ProjectDueDateEditorCell({
  onUpdateTargetDate,
  row,
}: {
  onUpdateTargetDate: (
    projectId: string,
    date: Date | null
  ) => Promise<unknown> | undefined;
  row: ProjectSummaryRow;
}) {
  const dueDateLabel = row.dueDateLabel;
  return (
    <DatePickerPopover
      onSelect={(date) => {
        onUpdateTargetDate(row.id, date)?.catch(ignoreRefusedTargetDate);
      }}
      trigger={
        <button
          aria-label={
            dueDateLabel
              ? `${PROJECT_SUMMARY_COLUMN_LABELS.dueDate}: ${dueDateLabel}`
              : PROJECT_SUMMARY_COLUMN_LABELS.dueDate
          }
          className="flex h-full w-full min-w-0 items-center rounded-sm text-left hover:bg-muted/50"
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          <ProjectDueDateValue row={row} />
        </button>
      }
      value={row.dueDateMs === null ? null : new Date(row.dueDateMs)}
    />
  );
}

function ignoreRefusedTargetDate() {}
