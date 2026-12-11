import {
  AssigneeCell,
  DueDateCell,
  PriorityCell,
} from "@repo/app/documents/components/table/cells/edit-cells";
import {
  ParentCell,
  ProjectCell,
  TypeCell,
  UpdatedCell,
} from "@repo/app/documents/components/table/cells/static-cells";
import { TagsCell } from "@repo/app/documents/components/table/cells/tags-cell";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import type { ComponentType } from "react";

export const CELL_RENDERERS: Record<
  DocumentColumn,
  ComponentType<{ item: DocumentRowItem }>
> = {
  [Col.Type]: TypeCell,
  [Col.Parent]: ParentCell,
  [Col.DueDate]: DueDateCell,
  [Col.Assignee]: AssigneeCell,
  [Col.Priority]: PriorityCell,
  [Col.Tags]: TagsCell,
  [Col.Updated]: UpdatedCell,
  [Col.Project]: ProjectCell,
};
