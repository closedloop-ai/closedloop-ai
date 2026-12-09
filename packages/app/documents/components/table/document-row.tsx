"use client";

import type { Artifact } from "@repo/api/src/types/artifact";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type {
  ArtifactHierarchyState,
  ArtifactViewDetails,
} from "@repo/api/src/types/project-tree";
import { resolveBranchDetailsNavigation } from "@repo/app/branches/lib/branch-details-navigation";
import { FavoriteButton } from "@repo/app/documents/components/favorite-button";
import { CELL_RENDERERS } from "@repo/app/documents/components/table/cells/cell-renderers";
import { NameCell } from "@repo/app/documents/components/table/cells/name-cell";
import { buildRankSlot } from "@repo/app/documents/components/table/cells/rank-slot";
import {
  RowEditContext,
  type RowEditHandlers,
} from "@repo/app/documents/components/table/row-edit-context";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import type { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import type { DocumentRowSelectionChange } from "@repo/app/documents/hooks/use-documents-legacy-row-selection";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import type { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { ROW_ACTIONS_COLUMN_ID } from "@repo/design-system/components/ui/grid-table";
import type { RowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { useGridTableV2TouchSelection } from "@repo/design-system/hooks/use-grid-table-v2-touch-selection";
import {
  ariaCellProps,
  ariaRowProps,
  FIRST_COLUMN_INDEX,
  getDataColumnIndex,
} from "@repo/design-system/lib/grid-table-aria";
import { GRID_TABLE_V2_ROW_TOUCH_PRESS_CLASS } from "@repo/design-system/lib/grid-table-v2-constants";
import { cn } from "@repo/design-system/lib/utils";
import { getStringRouteParam } from "@repo/navigation/route-param";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useRouteParams } from "@repo/navigation/use-route-params";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

export type DocumentRowItem =
  | {
      kind: "document";
      data: DocumentRowData;
      children?: DocumentRowItem[];
      hierarchy?: ArtifactHierarchyState;
    }
  | {
      kind: "project";
      data: ProjectWithDetails;
      children?: DocumentRowItem[];
      hierarchy?: ArtifactHierarchyState;
    }
  | {
      kind: "branch";
      data: Artifact & Pick<ArtifactViewDetails, "branchStatus">;
      children?: DocumentRowItem[];
      hierarchy?: ArtifactHierarchyState;
    }
  | {
      kind: "session";
      data: Artifact;
      children?: DocumentRowItem[];
      hierarchy?: ArtifactHierarchyState;
    };

export type DocumentRowProps = {
  item: DocumentRowItem;
  visibleColumns: DocumentColumn[];
  showCheckbox?: boolean;
  isSelected?: boolean;
  onSelectionChange?: DocumentRowSelectionChange;
  /**
   * The table's one row context menu (ISS-14491), opened by a right-click on
   * this row; the "..." overflow button it replaced (FEA-4242) is gone.
   */
  contextMenu?: RowContextMenu<DocumentRowItem>;

  isExpanded?: boolean;
  onToggleExpand?: () => void;

  indentDepth?: number;

  editHandlers?: RowEditHandlers;

  parentTitle?: string;

  parentHref?: string | null;

  reserveChevronSlot?: boolean;

  reserveRankSlot?: boolean;

  selectMode?: boolean;

  showBottomBorder?: boolean;

  rankInteractionMode?: RankInteractionMode;

  dragHandle?: React.ReactNode;

  placementLayout?: "manual";

  rowDragTargetProps?: Pick<ComponentPropsWithoutRef<"div">, "onPointerDown">;

  insideAriaTable?: boolean;
};

export function DocumentRow({
  item,
  visibleColumns,
  showCheckbox = false,
  isSelected = false,
  onSelectionChange,
  contextMenu,
  isExpanded,
  onToggleExpand,
  indentDepth = 0,
  editHandlers,
  parentTitle,
  parentHref,
  reserveChevronSlot = false,
  reserveRankSlot = false,
  selectMode,
  showBottomBorder = true,
  rankInteractionMode,
  dragHandle,
  placementLayout,
  rowDragTargetProps,
  insideAriaTable = false,
}: DocumentRowProps) {
  const resolveHref = useDocumentRowHref();

  const rankSlot = buildRankSlot(
    rankInteractionMode,
    dragHandle,
    reserveRankSlot
  );
  const gridTemplateColumns = getDocumentRowGridTemplateColumns(
    visibleColumns.length
  );

  const href = resolveHref(item);
  // ISS-14491 Q-012: the grid rows' one long-press timer opens this row's menu;
  // the row's checkbox stays its touch selection.
  const touchPress = useGridTableV2TouchSelection<DocumentRowItem>({
    enabled: false,
    getCurrentItem: () => item,
    getRowId: (row) => row.data.id,
    hasSelection: false,
    onLongPress: contextMenu?.onRowLongPress,
  });

  const nameCell = (
    <NameCell
      href={href}
      indentDepth={indentDepth}
      isExpanded={isExpanded}
      isSelected={isSelected}
      item={item}
      onSelectionChange={onSelectionChange}
      onToggleExpand={onToggleExpand}
      placementSlug={placementLayout === "manual"}
      rankSlot={rankSlot}
      reserveChevronSlot={reserveChevronSlot}
      selectMode={selectMode}
      showCheckbox={showCheckbox}
    />
  );

  // The favorite affordance in the row's trailing cell.
  const moreMenu =
    item.kind === "project" ? null : (
      <FavoriteButton artifactId={item.data.id} size="sm" />
    );

  return (
    <RowEditContext.Provider
      value={{ ...(editHandlers ?? {}), parentHref, parentTitle }}
    >
      <div className="w-full">
        <DocumentGridRow
          className={
            contextMenu?.onRowLongPress && GRID_TABLE_V2_ROW_TOUCH_PRESS_CLASS
          }
          gridTemplateColumns={gridTemplateColumns}
          insideAriaTable={insideAriaTable}
          isSelected={isSelected}
          item={item}
          moreMenu={moreMenu}
          nameCell={nameCell}
          rowHandlers={{
            onClickCapture: touchPress.onClickCapture,
            onContextMenu: (event) => {
              touchPress.onContextMenu(event);
              contextMenu?.onRowContextMenu(item, event);
            },
            onKeyDown: (event) => contextMenu?.onRowKeyDown(item, event),
            onPointerCancel: touchPress.onPointerCancel,
            onPointerDown: (event) => {
              contextMenu?.onRowPointerDown(event);
              touchPress.onPointerDown(item, event);
              if (!isManualTitleDragTarget(placementLayout, event.target)) {
                rowDragTargetProps?.onPointerDown?.(event);
              }
            },
            onPointerDownCapture: (event) => {
              if (isManualTitleDragTarget(placementLayout, event.target)) {
                rowDragTargetProps?.onPointerDown?.(event);
              }
            },
            onPointerMove: touchPress.onPointerMove,
            onPointerUp: touchPress.onPointerUp,
          }}
          showBottomBorder={showBottomBorder}
          visibleColumns={visibleColumns}
        />
      </div>
    </RowEditContext.Provider>
  );
}

export function getDocumentRowGridTemplateColumns(
  visibleColumnCount: number
): string {
  return [
    "minmax(350px, 1fr)",
    ...Array.from({ length: visibleColumnCount }, () => "minmax(80px, 124px)"),
    "88px",
  ].join(" ");
}

const LEAD_COLUMN_ID = "name";

/**
 * ISS-4761: total grid tracks one Documents-tree row occupies — the leading
 * (Name) track, one per visible data column, and the trailing action track.
 * It is also the trailing track's own 1-based `aria-colindex` (it is the last
 * one) and the table's `aria-colcount`.
 *
 * Derived from the SAME `grid-table-aria` arithmetic the shared header and
 * `GridTable` body use, rather than a local `+ 2`: the header/body pairing a
 * screen reader relies on holds only while both sides number the tracks
 * identically, and this table's template (`getDocumentRowGridTemplateColumns`)
 * carries the extra trailing track `GridTable`'s own count does not.
 */
export function getDocumentTableColumnCount(
  visibleColumnCount: number
): number {
  return getDataColumnIndex(FIRST_COLUMN_INDEX, visibleColumnCount);
}

/**
 * The semantic row owns the context menu and drag gestures. Its cells retain
 * focus for the title link and inline actions.
 */
function DocumentGridRow({
  className,
  gridTemplateColumns,
  insideAriaTable,
  isSelected,
  item,
  moreMenu,
  nameCell,
  rowHandlers,
  showBottomBorder,
  visibleColumns,
}: {
  className?: string;
  gridTemplateColumns: string;
  insideAriaTable: boolean;
  isSelected: boolean;
  item: DocumentRowItem;
  moreMenu: ReactNode;
  nameCell: ReactNode;
  rowHandlers: Pick<
    ComponentPropsWithoutRef<"div">,
    | "onClickCapture"
    | "onContextMenu"
    | "onKeyDown"
    | "onPointerCancel"
    | "onPointerDown"
    | "onPointerDownCapture"
    | "onPointerMove"
    | "onPointerUp"
  >;
  showBottomBorder: boolean;
  visibleColumns: DocumentColumn[];
}) {
  return (
    <div
      className={cn(
        "group/row relative grid min-h-11 min-w-fit [[data-dragging=true]_&]:bg-accent/40",
        isSelected
          ? "bg-accent/40 hover:bg-accent/60"
          : "bg-background hover:bg-muted/40",
        className
      )}
      data-grid-row=""
      data-grid-row-id={item.data.id}
      data-state={isSelected ? "selected" : undefined}
      {...ariaRowProps(insideAriaTable)}
      {...rowHandlers}
      style={{ gridTemplateColumns }}
    >
      {showBottomBorder && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 border-b"
        />
      )}
      <div
        {...ariaCellProps(insideAriaTable, FIRST_COLUMN_INDEX)}
        data-column-id={LEAD_COLUMN_ID}
      >
        {nameCell}
      </div>

      {visibleColumns.map((column, index) => {
        const CellRenderer = CELL_RENDERERS[column];
        return (
          <div
            {...ariaCellProps(
              insideAriaTable,
              getDataColumnIndex(FIRST_COLUMN_INDEX, index)
            )}
            data-column-id={column}
            key={column}
          >
            <CellRenderer item={item} />
          </div>
        );
      })}

      {}
      <div
        {...ariaCellProps(
          insideAriaTable,
          getDocumentTableColumnCount(visibleColumns.length)
        )}
        data-column-id={ROW_ACTIONS_COLUMN_ID}
      >
        <div className="flex h-full min-h-11 items-center border-l px-1 py-2">
          {moreMenu}
        </div>
      </div>
    </div>
  );
}

export function useDocumentRowHref(): (item: DocumentRowItem) => string | null {
  const params = useRouteParams();
  const buildOrgPath = useOrgPath();
  const branchNavigationEnabled = useFeatureFlagEnabledOptional(
    ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY
  );

  const activeTeamId = getStringRouteParam(params, "teamId") || undefined;

  return (item: DocumentRowItem) => {
    if (item.kind === "project") {
      const teamId = activeTeamId ?? item.data.teams[0]?.id;
      return teamId
        ? buildOrgPath(`/teams/${teamId}/projects/${item.data.id}`)
        : null;
    }
    if (item.kind === "branch") {
      const navigation = resolveBranchDetailsNavigation({
        branchArtifactId: item.data.id,
        hasCompatibilityProviderFallback:
          item.data.hasCompatibilityProviderFallback,
        productEligibility: item.data.productEligibility,
        rolloutEnabled: branchNavigationEnabled,
      });
      return navigation.href ? buildOrgPath(navigation.href) : null;
    }
    const route = getRowTypeConfig(item)?.route ?? null;
    return route ? buildOrgPath(route) : null;
  };
}

function isManualTitleDragTarget(
  placementLayout: "manual" | undefined,
  target: EventTarget | null
): boolean {
  return (
    placementLayout === "manual" &&
    target instanceof Element &&
    target.closest('a[draggable="false"]') !== null
  );
}
