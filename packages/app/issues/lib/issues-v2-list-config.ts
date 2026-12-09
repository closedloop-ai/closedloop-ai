import {
  ISSUES_PROTOTYPE_COLUMNS,
  issueDependenciesColumn,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-dependency-counts";
import { ISSUE_BRANCH_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-linked-branches";
import { RELATED_SESSIONS_COLUMN_ID } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { issueBranchColumn } from "../components/linked-work/issue-branch-cell";

export const ISSUES_V2_LIST_CONFIG = {
  defaultVisibleColumnIds: [
    ...ISSUES_PROTOTYPE_COLUMNS.filter(
      (columnId) => columnId !== "currentVersion"
    ),
    ISSUE_DEPENDENCIES_COLUMN_ID,
    ISSUE_BRANCH_COLUMN_ID,
  ],
  additionalColumns: [
    issueDependenciesColumn(),
    { ...issueBranchColumn(), insertBefore: RELATED_SESSIONS_COLUMN_ID },
  ],
  viewStateKey: "issues-v2-index",
} as const;
