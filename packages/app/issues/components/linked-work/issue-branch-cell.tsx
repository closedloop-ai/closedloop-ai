"use client";

import type { ArtifactLinkedBranch } from "@repo/api/src/types/artifact-linked-branches";
import { ISSUE_BRANCH_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-linked-branches";
import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import {
  LINKED_WORK_BRANCH_STATE_LABELS,
  type LinkedWorkBranchState,
  LinkedWorkBranchStateChip,
  linkedWorkBranchState,
} from "./linked-work-card";

export function IssueBranchCell({
  states = [],
}: Readonly<{ states?: readonly LinkedWorkBranchState[] }>) {
  const [first, ...rest] = states;
  if (first === undefined) {
    return <GridEmptyValue />;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <LinkedWorkBranchStateChip state={first} />
      {rest.length > 0 ? (
        <span className="text-muted-foreground text-xs">
          +{rest.length}
          <span className="sr-only">
            {` more: ${rest.map((state) => LINKED_WORK_BRANCH_STATE_LABELS[state]).join(", ")}`}
          </span>
        </span>
      ) : null}
    </span>
  );
}

export function IssueLinkedBranchesCell({
  branches,
  isLoading,
}: Readonly<{
  branches?: readonly ArtifactLinkedBranch[];
  isLoading: boolean;
}>) {
  if (isLoading) {
    return <Skeleton aria-hidden className="h-5 w-full" />;
  }
  if (branches === undefined) {
    return <GridEmptyValue title="Unavailable" />;
  }
  return (
    <IssueBranchCell
      states={branches.map((branch) =>
        linkedWorkBranchState(branch.pullRequest)
      )}
    />
  );
}

export function issueBranchColumn(): ArtifactListColumnExtension {
  return {
    id: ISSUE_BRANCH_COLUMN_ID,
    label: "Branch",
    kind: ColumnFieldKind.Choice,
    width: columnWidthBounds(190),
    sortable: false,
    filterable: false,
    groupable: false,
    renderCell: () => <GridEmptyValue title="Unavailable" />,
  };
}
