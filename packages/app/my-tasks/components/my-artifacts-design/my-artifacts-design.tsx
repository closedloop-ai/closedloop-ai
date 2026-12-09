"use client";

import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  TableDateCell,
  TableTextCell,
} from "@repo/design-system/components/ui/table-cell-primitives";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ISSUE_PROJECT_COLUMN_ID,
  issuesPrototypeColumns,
} from "../../../artifacts/components/artifact-list-model";
import {
  artifactListEmptyState,
  artifactListState,
} from "../../../artifacts/lib/artifact-list-state";
import { ArtifactBulkActionBar } from "../../../shared/components/generic-artifact-surface/bulk-action-bar";
import { EditableArtifactLead } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-cells";
import { primaryNavIcon } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";
import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactListSharedToolbar } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shared-toolbar";
import type { ArtifactListHostRendering } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { useGenericArtifactListController } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller";
import { GenericArtifactListView } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-shells";
import type { GenericArtifact } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import { formatDate, formatDateTime } from "../../../shared/lib/date-utils";
import { ShellNavigationRouteId } from "../../../shared/lib/shell-navigation-contract";
import { PageChrome } from "../../../shell/v2/components/web-master-preview/components/page-chrome";
import { myArtifactsBulkActions } from "./my-artifacts-bulk-actions";
import {
  type ArtifactAssignment,
  MY_ARTIFACTS_VIEWER,
  myArtifactAssignments,
  myArtifacts,
  withFixtureIds,
} from "./my-artifacts-design-fixtures";
import { myArtifactsLabels } from "./my-artifacts-design-labels";
import {
  compareAssignedOn,
  countNewAssignments,
  isNewAssignment,
  sortByAssignedOn,
} from "./my-artifacts-design-model";

export const MyArtifactsView = {
  All: "all",
  NewAssignments: "new-assignments",
} as const;
export type MyArtifactsView =
  (typeof MyArtifactsView)[keyof typeof MyArtifactsView];

export type MyArtifactsDesignProps = {
  artifacts?: readonly GenericArtifact[];
  assignments?: Readonly<Record<string, ArtifactAssignment>>;
  initialView?: MyArtifactsView;

  onNewCountChange?: (count: number) => void;
};

export function MyArtifactsDesign({
  artifacts = myArtifacts,
  assignments: initialAssignments = myArtifactAssignments,
  initialView = MyArtifactsView.All,
  onNewCountChange,
}: MyArtifactsDesignProps) {
  const [rows, setRows] = useState(artifacts);
  const [assignments, setAssignments] = useState(initialAssignments);
  const [view, setView] = useState<MyArtifactsView>(initialView);
  const newCount = countNewAssignments(rows, assignments);
  useEffect(() => {
    onNewCountChange?.(newCount);
  }, [newCount, onNewCountChange]);

  const shown = useMemo(
    () =>
      sortByAssignedOn(
        view === MyArtifactsView.NewAssignments
          ? rows.filter((row) => isNewAssignment(assignments[row.id]))
          : rows,
        assignments
      ),
    [assignments, rows, view]
  );
  const markSeen = useCallback((id: string) => {
    setAssignments((current) => {
      const assignment = current[id];
      return assignment
        ? { ...current, [id]: { ...assignment, seen: true } }
        : current;
    });
  }, []);

  const onArtifactsChange = useCallback(
    (next: readonly GenericArtifact[]) =>
      setRows((current) => withEditedRows(current, next.map(withFixtureIds))),
    []
  );
  const columns = useMemo(() => myArtifactsColumns(assignments), [assignments]);
  const controller = useGenericArtifactListController({
    additionalColumns: columns,
    artifacts: shown,
    controlledArtifacts: true,
    currentUser: MY_ARTIFACTS_VIEWER,
    defaultVisibleColumnIds: DEFAULT_VISIBLE_COLUMN_IDS,
    onArtifactsChange,
    onOpenArtifact: (artifact) => markSeen(artifact.id),
    persistenceKey: null,
    hasDateDimension: false,
    showAddArtifactButton: false,
    showBoardAddButton: false,
    showDateRangeControl: false,
    showSummaryCards: false,
    tableQuickFilters: true,

    hideCompletedByDefault: false,
    variant: "page",
  });
  const state = artifactListState({
    dateDimension: controller.dateDimension,
    filtersActive:
      controller.filtersActive || view === MyArtifactsView.NewAssignments,
    isServerPaged: false,
    localMatchCount: controller.sortedArtifacts.length,
    read: {
      isLoading: false,
      isFetching: false,
      isError: false,
      rowCount: rows.length,
    },
  });
  const emptyState = artifactListEmptyState(
    state,
    "artifacts",
    () => undefined
  );
  const selectedIds = [...controller.selectedArtifactIds];
  const host: ArtifactListHostRendering = {
    bulkActions: selectedIds.length ? (
      <ArtifactBulkActionBar
        actions={myArtifactsBulkActions({
          artifacts: rows,
          assignments,
          controller,
          markSeen,
          selectedIds,
        })}
        minimumSelectedRows={1}
        onClear={() => controller.setSelectedArtifactIds(new Set())}
        onRetainSelection={(ids) =>
          controller.setSelectedArtifactIds(new Set(ids))
        }
        rowIds={selectedIds}
      />
    ) : null,
    // My Artifacts' own sidebar icon, read from the primary nav registry like
    // Documents and Issues: the "artifacts" noun alone gives Project Details'
    // (Nerys, 2026-12-01, ISS-14495).
    emptyState: emptyState && {
      ...emptyState,
      icon: primaryNavIcon(ShellNavigationRouteId.MyTasks),
    },
    rowPlacement: SELECT_BY_DRAG,
    renderSharedToolbar: (shell) => (
      <ArtifactListSharedToolbar
        controller={shell}
        foldWhenCrowded
        leading={<MyArtifactsViewToggle onChange={setView} value={view} />}
        toolbarAddField={false}
      />
    ),
    renderLead: (artifact, context) => (
      <NewAssignmentLead
        fresh={isNewAssignment(assignments[artifact.id])}
        lead={
          <EditableArtifactLead
            artifact={artifact}
            narrow={context.isNarrowList}
            onCommit={controller.updateArtifactTitle}
            onOpenArtifact={controller.onOpenArtifact}
          />
        }
      />
    ),
  };
  return (
    <PageChrome
      breadcrumbs={[{ label: myArtifactsLabels.title, isCurrent: true }]}
    >
      <GenericArtifactListView controller={controller} host={host} />
    </PageChrome>
  );
}

function MyArtifactsViewToggle({
  onChange,
  value,
}: {
  onChange: (view: MyArtifactsView) => void;
  value: MyArtifactsView;
}) {
  return (
    <ToggleGroup
      className="max-w-full flex-wrap"
      onValueChange={(next) => {
        const match = Object.values(MyArtifactsView).find(
          (candidate) => candidate === next
        );
        if (match) {
          onChange(match);
        }
      }}
      size="sm"
      type="single"
      value={value}
      variant="outline"
    >
      <ToggleGroupItem value={MyArtifactsView.All}>
        {myArtifactsLabels.all}
      </ToggleGroupItem>
      <ToggleGroupItem value={MyArtifactsView.NewAssignments}>
        {myArtifactsLabels.newAssignments}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function NewAssignmentLead({
  fresh,
  lead,
}: {
  fresh: boolean;
  lead: ReactNode;
}) {
  return (
    <div
      className="flex min-w-0 items-center gap-2"
      data-new-assignment={fresh ? "true" : "false"}
    >
      <span className="flex size-2 shrink-0 items-center justify-center">
        {fresh ? (
          <span
            aria-label={myArtifactsLabels.newAssignment}
            className="size-2 rounded-full bg-primary"
            role="img"
          />
        ) : null}
      </span>
      <div className="min-w-0 flex-1">{lead}</div>
    </div>
  );
}

const ASSIGNED_ON_COLUMN_ID = "assignedOn";

const DEFAULT_VISIBLE_COLUMN_IDS: readonly string[] = [
  "status",
  ISSUE_PROJECT_COLUMN_ID,
  ASSIGNED_ON_COLUMN_ID,
  "updated",
];

function myArtifactsColumns(
  assignments: Readonly<Record<string, ArtifactAssignment>>
): ArtifactListColumnExtension[] {
  const project = issuesPrototypeColumns().find(
    ({ id }) => id === ISSUE_PROJECT_COLUMN_ID
  );
  if (!project) {
    throw new Error("the shared Project column is missing");
  }
  return [
    {
      ...project,
      insertBefore: "updated",
      renderCell: (artifact) =>
        artifact.project ? (
          <TableTextCell value={artifact.project} />
        ) : (
          <GridEmptyValue />
        ),
    },
    {
      id: ASSIGNED_ON_COLUMN_ID,
      label: myArtifactsLabels.assignedOn,
      kind: ColumnFieldKind.Date,
      width: columnWidthBounds(150),
      insertBefore: "updated",
      sortable: true,
      compare: (left, right, direction) =>
        compareAssignedOn(
          assignments[left.id],
          assignments[right.id],
          direction
        ),
      renderCell: (artifact) => {
        const assignedOn = assignments[artifact.id]?.assignedOn ?? null;
        return (
          <TableDateCell
            fullValue={assignedOn ? formatDateTime(assignedOn) : undefined}
            value={assignedOn ? formatDate(assignedOn) : null}
          />
        );
      },
    },
  ];
}

function withEditedRows(
  current: readonly GenericArtifact[],
  next: readonly GenericArtifact[]
): readonly GenericArtifact[] {
  const byId = new Map(next.map((row) => [row.id, row]));
  const merged = current.map((row) => byId.get(row.id) ?? row);
  return merged.every((row, index) => row === current[index])
    ? current
    : merged;
}

const SELECT_BY_DRAG: NonNullable<ArtifactListHostRendering["rowPlacement"]> = {
  offered: false,
  enabled: false,
  canDrop: () => false,
  onDrop: noDrop,
};

function noDrop() {}
