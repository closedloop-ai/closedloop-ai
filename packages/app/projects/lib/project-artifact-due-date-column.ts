import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import {
  type ArtifactListColumn,
  columnWidthBounds,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { DUE_DATE_LABEL } from "../../shared/lib/due-date-label";

export const PROJECT_DUE_DATE_COLUMN_ID = "dueDate";

export const PROJECT_DUE_DATE_COLUMN = {
  id: PROJECT_DUE_DATE_COLUMN_ID,
  insertBefore: "updated",
  kind: ColumnFieldKind.Date,
  label: DUE_DATE_LABEL,
  width: columnWidthBounds(124),
} satisfies ArtifactListColumn & { insertBefore: string };
