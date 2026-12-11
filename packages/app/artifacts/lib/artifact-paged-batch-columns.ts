import type { PagedBatchColumn } from "@repo/app/shared/lib/paged-list-source";
import { ISSUE_BRANCH_COLUMN_ID } from "./artifact-linked-branches";

export const ARTIFACT_PAGED_BATCH_COLUMNS: readonly PagedBatchColumn[] = [
  {
    id: "interactions",
    columnIds: ["collaborators", "comments"],
    enabled: ({ layout, columnVisible }) => layout === "board" || columnVisible,
  },
  {
    id: "relatedSessions",
    columnIds: ["relatedSessions"],
  },
  {
    id: ISSUE_BRANCH_COLUMN_ID,
    columnIds: [ISSUE_BRANCH_COLUMN_ID],
  },
];
