"use client";

import { Priority } from "@repo/api/src/types/common";
import { GROUP_BY_LABELS, GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  ALL_ARTIFACT_COLUMNS,
  ARTIFACT_COLUMN_LABELS,
  DocumentColumn as Col,
  type ColumnVisibility,
  type DocumentColumn,
} from "@repo/app/shared/hooks/use-column-visibility";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import {
  TableViewMenu as SharedTableViewMenu,
  type TableViewMode as SharedTableViewMode,
} from "@repo/design-system/components/ui/table-view-menu";
import {
  CalendarIcon,
  ClockIcon,
  FileIcon,
  FolderIcon,
  ListTreeIcon,
  TagIcon,
  UserIcon,
} from "lucide-react";
import type { ReactNode } from "react";

const COLUMN_ICONS: Partial<Record<DocumentColumn, ReactNode>> = {
  [Col.Type]: <FileIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.Assignee]: <UserIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.Parent]: <ListTreeIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.Priority]: <PriorityIcon priority={Priority.Medium} size={16} />,
  [Col.Tags]: <TagIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.DueDate]: <CalendarIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.Updated]: <ClockIcon className="h-4 w-4 text-muted-foreground" />,
  [Col.Project]: <FolderIcon className="h-4 w-4 text-muted-foreground" />,
};

export type TableViewMode = SharedTableViewMode;

type TableViewMenuProps = Readonly<{
  visibility?: ColumnVisibility;
  onToggle?: (column: DocumentColumn) => void;
  columns?: DocumentColumn[];
  groupBy?: GroupByMode;
  onChangeGroupBy?: (mode: GroupByMode) => void;
  view?: TableViewMode;
  onChangeView?: (view: TableViewMode) => void;
  onResetView?: () => void;
  onResetToStackRank?: () => void;
}>;

const GROUP_BY_OPTIONS: GroupByMode[] = [
  GroupByMode.None,
  GroupByMode.Status,
  GroupByMode.Assignee,
  GroupByMode.Priority,
];

export function TableViewMenu({
  visibility,
  onToggle,
  columns = ALL_ARTIFACT_COLUMNS,
  groupBy,
  onChangeGroupBy,
  view,
  onChangeView,
  onResetView,
  onResetToStackRank,
}: TableViewMenuProps) {
  return (
    <SharedTableViewMenu
      columns={
        visibility
          ? columns.map((column) => ({
              id: column,
              icon: COLUMN_ICONS[column],
              label: ARTIFACT_COLUMN_LABELS[column],
              visible: visibility[column],
            }))
          : undefined
      }
      groupByOptions={GROUP_BY_OPTIONS.map((mode) => ({
        value: mode,
        label: GROUP_BY_LABELS[mode],
      }))}
      groupByValue={groupBy}
      onChangeGroupBy={(mode) => onChangeGroupBy?.(mode as GroupByMode)}
      onChangeView={onChangeView}
      onResetToStackRank={onResetToStackRank}
      onResetView={onResetView}
      onToggleColumn={(columnId) => onToggle?.(columnId as DocumentColumn)}
      view={view}
    />
  );
}
