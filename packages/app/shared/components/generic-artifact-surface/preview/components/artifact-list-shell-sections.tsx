"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactStatusCellTruncation } from "@repo/app/shared/components/artifact-status/artifact-status-cell-truncation";
import {
  type ArtifactBoardSelectionIntent,
  artifactBoardSelectionFromIntent,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import {
  pagedListAppendsEndLoading,
  pagedListGroupLoadingSlots,
  pagedListLoadsUnderCells,
} from "@repo/app/shared/components/paged-list-group-loading";
import {
  PagedListLoading,
  PagedListLoadingLayoutProvider,
} from "@repo/app/shared/components/paged-list-loading";
import { ProductGridTableV2 as GridTable } from "@repo/app/shared/components/product-grid-table-v2";
import { tableGroupCollapsePort } from "@repo/app/shared/lib/table-collapsed-groups";
import { dragPreviewCount } from "@repo/design-system/components/ui/drag-preview-chip";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { useIsomorphicLayoutEffect } from "@repo/design-system/hooks/use-isomorphic-layout-effect";
import {
  useMediaQuery,
  useViewportWidth,
} from "@repo/design-system/hooks/use-media-query";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import {
  formatGridCardSelectionLabel,
  resolveGridColumnTracks,
} from "@repo/design-system/lib/grid-table-aria";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import {
  GRID_TABLE_V2_NARROW_VIEWPORT_QUERY,
  isGridTableV2NarrowMode,
} from "@repo/design-system/lib/grid-table-v2-responsive";
import {
  LEAD_CELL_COLUMN_KEY,
  LEADING_COLUMN_DATA_ID,
} from "@repo/design-system/lib/grid-table-v2-rows";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { LIST_LEAD_COLUMN_LABEL } from "../../../list-lead-column-label";
import { genericArtifactStatusCapability } from "../../generic-artifact-status";
import type { GenericArtifact } from "../fixtures";
import { artifactDateComparisonLabel } from "./artifact-date-dimension";
import {
  artifactParentIds,
  buildArtifactHierarchyForest,
  flattenVisibleArtifactHierarchy,
} from "./artifact-hierarchy";
import { ArtifactHierarchyControls } from "./artifact-hierarchy-controls";
import { artifactManualMoveTarget } from "./artifact-hierarchy-view";
import { artifactLeadTrack } from "./artifact-lead-track";
import { ArtifactListBoardView } from "./artifact-list-board";
import { renderGenericArtifactCell } from "./artifact-list-cells";
import { ARTIFACT_LIST_GRID_CAPABILITIES } from "./artifact-list-grid-capabilities";
import { renderArtifactReorderControl } from "./artifact-list-grid-lead";
import { resolveArtifactGroupDestination } from "./artifact-list-group-drop";
import {
  flatKeyboardNestRows,
  renderArtifactKeyboardNestHandle,
} from "./artifact-list-keyboard-nest";
import { TagEditorContext } from "./artifact-list-model";
import { artifactRouteGrouping } from "./artifact-list-route-state";
import { artifactRowPlacementGridProps } from "./artifact-list-row-placement-grid";
import {
  type ArtifactListHostRendering,
  renderArtifactHostSlot,
} from "./artifact-list-shell-content";
import type { useGenericArtifactListController } from "./artifact-list-shell-controller";
import {
  hasReaderStatusWidth,
  STATUS_COLUMN_ID,
} from "./artifact-list-status-fit";
import type { ArtifactStatusBoard } from "./artifact-status-board";
import { ArtifactSummaryBand } from "./artifact-summary-band";

type ArtifactListShellController = ReturnType<
  typeof useGenericArtifactListController
> & { host?: ArtifactListHostRendering };

export function useArtifactListResultsRef(
  controller: ArtifactListShellController
) {
  const { listResultsRef } = controller;
  const hostResultsRef = controller.host?.resultsRef;

  const [, setResultsElement] = useState<HTMLElement | null>(null);
  return useCallback(
    (element: HTMLElement | null) => {
      const div = element instanceof HTMLDivElement ? element : null;
      listResultsRef.current = div;
      setResultsElement(div);
      if (typeof hostResultsRef === "function") {
        hostResultsRef(div);
      } else if (hostResultsRef) {
        hostResultsRef.current = div;
      }
    },
    [hostResultsRef, listResultsRef]
  );
}

export function artifactListSummary(
  controller: ArtifactListShellController
): ReactNode {
  const { dateDimension, showSummaryCards, summaryMetrics, visibleMetricKeys } =
    controller;
  return renderArtifactHostSlot(
    controller.host,
    "summary",
    showSummaryCards ? (
      <ArtifactSummaryBand>
        <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 md:snap-none">
          {summaryMetrics
            .filter((metric) => visibleMetricKeys.has(metric.key))
            .map((metric) => (
              <MetricCard
                className="shrink-0 basis-[calc(100%_-_2.5rem)] snap-start md:min-w-44 md:flex-1 md:basis-auto"
                delta={metric.delta}
                deltaLabel={artifactDateComparisonLabel(dateDimension)}
                deltaPolarity={metric.deltaPolarity}
                info={metric.info}
                key={metric.key}
                label={metric.label}
                value={metric.value}
              />
            ))}
        </div>
      </ArtifactSummaryBand>
    ) : null
  );
}

export function ArtifactListResultsBody({
  controller,
}: Readonly<{ controller: ArtifactListShellController }>) {
  return (
    <>
      {controller.host?.resultsNotice}
      {controller.host && "resultsState" in controller.host ? (
        <ArtifactListLoadingLayout controller={controller}>
          {controller.host.resultsState}
        </ArtifactListLoadingLayout>
      ) : (
        <>
          <ArtifactListRows controller={controller} />
          {controller.layout === "board"
            ? artifactAppendContent(controller.host)
            : null}
        </>
      )}
    </>
  );
}

function ArtifactListRows({
  controller,
}: Readonly<{ controller: ArtifactListShellController }>) {
  const { layout, tagEditorContext } = controller;
  return (
    <TagEditorContext.Provider value={tagEditorContext}>
      {layout === "board" ? (
        <ArtifactListBoard controller={controller} />
      ) : (
        <ArtifactListGrid controller={controller} />
      )}
    </TagEditorContext.Provider>
  );
}

function ArtifactListBoard({
  controller,
}: Readonly<{ controller: ArtifactListShellController }>) {
  const {
    applyGroupDrop,
    changeArtifactStatus,
    creationConfig,
    displayedArtifacts,
    groupBy,
    groupedArtifacts,
    onOpenArtifact,
    onOpenArtifactHref,
    secondaryGroupBy,
    selectedArtifactIds,
    selectionNoun,
    selectionAnchorId,
    setAddArtifactOpen,
    setBoardCreationStatus,
    setSelectedArtifactIds,
    showBoardAddButton,
    statusBoard,
  } = controller;
  const boardProps: ComponentProps<typeof ArtifactStatusBoard> = {
    canGroupDrop: controller.host?.canGroupDrop,
    config: statusBoard,
    defaultKind: creationConfig.kind,
    groupBy,
    groups: groupedArtifacts ?? [],
    noun: selectionNoun,
    onAdd:
      showBoardAddButton && statusBoard.editable
        ? (status) => {
            if (controller.host?.onRequestBoardCreate) {
              controller.host.onRequestBoardCreate(status);
              return;
            }
            setBoardCreationStatus(status);
            setAddArtifactOpen(true);
          }
        : undefined,
    onGroupDrop: (id, field, value, secondaryField, secondaryValue) =>
      applyGroupDrop(
        id,
        field,
        value,
        secondaryField,
        secondaryValue,
        undefined,
        ArtifactStatusEditSurface.Board
      ),
    onOpen: onOpenArtifact,
    onOpenHref: onOpenArtifactHref,
    onStatusChange: (id, status) =>
      changeArtifactStatus(id, status, ArtifactStatusEditSurface.Board),
    renderStatusMenu: controller.host?.renderBoardStatusMenu,
    renderTitle: controller.host?.renderBoardTitle,
    secondaryGroupBy,
  };
  return (
    <ArtifactListBoardView
      {...boardProps}
      loadLanePagesOnMount={controller.host?.loadBoardLanePagesOnMount}
      onLaneNearEnd={controller.host?.onCellNearEnd}
      onSelectionChange={(artifactId, intent) => {
        const rootIds = displayedArtifacts
          .filter((artifact) => !artifact.parentArtifactId)
          .map((artifact) => artifact.id);
        setSelectedArtifactIds((current) =>
          boardSelectionFromIntent(
            current,
            rootIds,
            artifactId,
            intent,
            selectionAnchorId
          )
        );
      }}
      onStatusChange={(id, status) =>
        changeArtifactStatus(id, status, ArtifactStatusEditSurface.Board)
      }
      selectedIds={selectedArtifactIds}
    />
  );
}

function boardSelectionFromIntent(
  current: ReadonlySet<string>,
  rootIds: readonly string[],
  artifactId: string,
  intent: ArtifactBoardSelectionIntent,
  anchorRef: { current: string | null }
) {
  return new Set(
    artifactBoardSelectionFromIntent(
      [...current],
      rootIds,
      artifactId,
      intent,
      anchorRef
    )
  );
}

function ArtifactListGrid({
  controller,
}: Readonly<{ controller: ArtifactListShellController }>) {
  const {
    applyGroupDrop,
    columnLayout,
    displayedArtifacts,
    gridColumns,
    groupBy,
    groupedArtifacts,
    handleArtifactRowClick,
    handleArtifactRowKeyboardNavigate,
    handleArtifactRowRangeDrag,
    hierarchyPage,
    hierarchyView,
    reconcileSelection,
    secondaryGroupBy,
    selectedArtifactIds,
    selectAllVisibleArtifacts,
    statusBoard,
    toggleArtifactSelection,
  } = controller;
  const hierarchyGrid = controller.host?.hierarchyGrid === true;
  const pagedSource = controller.host?.pagedSource;
  const viewportWidth = useViewportWidth();
  const rowPlacement = controller.host?.rowPlacement;

  const groupDropWritesOrder = controller.host?.groupDropWritesOrder === true;
  const groupDropOffered =
    isGroupDropOffered(
      groupBy,
      secondaryGroupBy,
      statusBoard.editable,
      controller.host?.canGroupDropField
    ) && !(groupDropWritesOrder && rowPlacement?.offered !== true);
  const hierarchyDragAvailable = artifactListDragAvailable(
    controller.host,
    viewportWidth
  );
  const hostRenderHandle = controller.host?.renderRowHandle;
  const hierarchyInsetRef = useRef<HTMLSpanElement>(null);
  const leadingGeometry = useRenderedLeadingResizeGeometry(
    controller,
    hierarchyInsetRef
  );
  const columnProps = ARTIFACT_LIST_GRID_CAPABILITIES.columns(
    controller,
    leadingGeometry?.width,
    hierarchyGrid ? leadingGeometry?.hierarchyInset : undefined
  );
  const tree = useArtifactListGridTree(
    controller,
    hierarchyGrid,
    columnLayout.gridTemplateColumns
  );
  const { columnIds: loadingColumnIds, columnTracks: loadingColumnTracks } =
    artifactListLoadingColumns(controller);
  const inlineCreateGridProps = ARTIFACT_LIST_GRID_CAPABILITIES.inlineCreate(
    controller,
    tree.gridTemplateColumns
  );
  const trailingHeader =
    ARTIFACT_LIST_GRID_CAPABILITIES.trailingHeader(controller);
  const groupLoading = pagedListGroupLoadingSlots(
    pagedSource,
    {
      columnIds: loadingColumnIds,
      columnTracks: loadingColumnTracks,
      gridTemplateColumns: tree.gridTemplateColumns,
    },
    inlineCreateGridProps.renderAfterGroup
  );
  let renderHandle = hostRenderHandle;
  if (hierarchyGrid) {
    renderHandle = hierarchyDragAvailable
      ? tree.renderReorderControl
      : undefined;
  }
  const rowHandle = hostRenderHandle ? { renderHandle } : undefined;

  const canDragArtifactRow = (artifact: GenericArtifact) =>
    !(groupBy === "status" || secondaryGroupBy === "status") ||
    (statusBoard.editable &&
      genericArtifactStatusCapability(artifact).editable);

  const keyboardNestHandle = (artifact: GenericArtifact) =>
    rowPlacement && hierarchyDragAvailable && !controller.sortActive
      ? renderArtifactKeyboardNestHandle({
          artifact,
          beforeNest: hierarchyGrid ? tree.focusRowHandle : undefined,
          rowPlacement,
          rows: () =>
            hierarchyGrid
              ? hierarchyView.rows
              : flatKeyboardNestRows(
                  artifact.id,
                  displayedArtifacts,
                  groupedArtifacts
                ),
          selectedIds: selectedArtifactIds,
        })
      : null;
  const rowPlacementGrid = artifactRowPlacementGridProps({
    canDragRow: canDragArtifactRow,
    dropAvailable: hierarchyDragAvailable,
    groupDropOffered,
    hostHandle: hostRenderHandle
      ? (artifact) => renderHandle?.(artifact) ?? null
      : (artifact) =>
          (hierarchyGrid
            ? tree.renderReorderControl(artifact)
            : renderArtifactReorderControl(controller, artifact)) ??
          keyboardNestHandle(artifact),
    hostOwnsHandle: hostRenderHandle !== undefined,
    onRangeDrag: handleArtifactRowRangeDrag,
    rowPlacement,
    selectedIds: selectedArtifactIds,
    sortActive: controller.sortActive,
  });
  const grid = (
    <GridTable
      canDragRow={canDragArtifactRow}
      canDropOnGroup={(artifact, group, subgroup) => {
        const secondary =
          secondaryGroupBy === "none" ? undefined : secondaryGroupBy;
        if (controller.host?.canGroupDrop) {
          return controller.host.canGroupDrop(
            artifact,
            groupBy,
            group.key,
            secondary,
            subgroup?.key
          );
        }
        return (
          resolveArtifactGroupDestination(
            artifact,
            groupBy,
            group.key,
            secondary,
            subgroup?.key
          ) !== null
        );
      }}
      canDropOnRow={rowPlacementGrid.canDropOnRow}
      collapsePinnedLead={controller.host?.collapsePinnedLead}
      collapseRowLabel="Collapse row"
      columnOrder={columnProps.columnOrder}
      columns={gridColumns}
      columnWidths={columnProps.columnWidths}
      compactTreeLead={controller.host?.compactTreeLead}
      enableRowRangeDrag={rowPlacementGrid.enableRowRangeDrag}
      expandRowLabel="Expand row"
      favorite={ARTIFACT_LIST_GRID_CAPABILITIES.favorite(controller)}
      getCardSelectionLabel={(artifact, selected) =>
        formatGridCardSelectionLabel(artifact.title, selected)
      }
      getChildren={
        hierarchyGrid
          ? (artifact) => tree.children?.get(artifact.id)
          : undefined
      }
      getRowId={(artifact) => artifact.id}
      gridTemplateColumns={tree.gridTemplateColumns}
      groupCollapse={tableGroupCollapsePort({
        collapsedGroups: controller.collapsedGroups,
        grouping: artifactRouteGrouping(
          groupBy,
          secondaryGroupBy,
          controller.groupOrder,
          controller.secondaryGroupOrder
        ),
        groups: groupedArtifacts,
        isCompletePopulation: false,
        onCollapsedGroupsChange: controller.setCollapsedGroups,
      })}
      groups={groupedArtifacts}
      headerActions={columnProps.headerActions}
      isRowSelected={(artifact) => selectedArtifactIds.has(artifact.id)}
      items={hierarchyGrid ? [...hierarchyPage.pagedRows] : displayedArtifacts}
      leadingColumnWidth={columnProps.leadingColumnWidth}
      leadingLabel={LIST_LEAD_COLUMN_LABEL}
      leadingSortKey={columnProps.leadingSortKey}
      mode="auto"
      movableColumnIds={columnProps.movableColumnIds}
      onColumnOrderChange={columnProps.onColumnOrderChange}
      onColumnWidthChange={columnProps.onColumnWidthChange}
      onGroupDrop={
        groupDropOffered
          ? (artifact, group, subgroup, placement) =>
              applyGroupDrop(
                artifact.id,
                groupBy,
                group.key,
                secondaryGroupBy === "none" ? undefined : secondaryGroupBy,
                subgroup?.key,
                placement,
                ArtifactStatusEditSurface.InlineCell
              )
          : undefined
      }
      onLeadingColumnWidthChange={columnProps.onLeadingColumnWidthChange}
      onRenderedItemsChange={reconcileSelection}
      onRowClick={(artifact, event, renderedItems) => {
        if (event.currentTarget.hasAttribute("data-grid-card-id")) {
          toggleArtifactSelection(artifact);
          return;
        }
        handleArtifactRowClick(artifact, event, renderedItems);
      }}
      onRowDrop={rowPlacementGrid.onRowDrop}
      onRowKeyboardNavigate={(artifact, event, renderedItems) => {
        if (event.currentTarget.hasAttribute("data-grid-card-id")) {
          toggleArtifactSelection(artifact);
          return;
        }
        handleArtifactRowKeyboardNavigate(artifact, event, renderedItems);
      }}
      onRowPointerDown={rowPlacementGrid.onRowPointerDown}
      onRowRangeDrag={rowPlacementGrid.onRowRangeDrag}
      onRowSelectionToggle={toggleArtifactSelection}
      onSelectAllRows={selectAllVisibleArtifacts}
      onSort={columnProps.onSort}
      pinLeadColumn
      renderAfterGroup={groupLoading.renderAfterGroup}
      renderAfterItem={inlineCreateGridProps.renderAfterItem}
      renderAfterRows={inlineCreateGridProps.renderAfterRows}
      renderAfterSubgroup={groupLoading.renderAfterSubgroup}
      renderCell={(columnId, artifact) => {
        const cell = renderArtifactGridCell(controller, columnId, artifact);
        return columnId === STATUS_COLUMN_ID &&
          hasReaderStatusWidth(controller.columnWidths) ? (
          <ArtifactStatusCellTruncation.Provider value>
            {cell}
          </ArtifactStatusCellTruncation.Provider>
        ) : (
          cell
        );
      }}
      renderLead={(artifact, context) =>
        ARTIFACT_LIST_GRID_CAPABILITIES.lead(
          controller,
          artifact,
          context,
          hierarchyGrid
        )
      }
      renderRowContextMenu={controller.host?.renderRowContextMenu}
      resizableColumnIds={columnProps.resizableColumnIds}
      rowDrag={rowPlacementGrid.rowDrag}
      rowDragPreviewCount={(artifact) =>
        dragPreviewCount(artifact.id, controller.selectedArtifactIds)
      }
      rowDragPreviewLabel={
        hierarchyDragAvailable ? (artifact) => artifact.title : undefined
      }
      rowExpansion={
        hierarchyGrid
          ? {
              isExpanded: hierarchyView.isExpanded,
              setExpanded: (rowId, expanded) => {
                if (hierarchyView.isExpanded(rowId) !== expanded) {
                  hierarchyView.toggleExpanded(rowId);
                }
              },
            }
          : undefined
      }
      rowHandle={rowHandle}
      sortBy={columnProps.sortBy}
      sortDir={columnProps.sortDir}
      trailingContent={artifactAppendContent(
        controller.host,
        tree.gridTemplateColumns,
        loadingColumnIds,
        loadingColumnTracks
      )}
      trailingHeader={trailingHeader}
      trailingWidthContext={controller.host?.pagedSource !== undefined}
    />
  );

  return hierarchyGrid ? (
    <div className="w-full min-w-0 max-w-full" ref={tree.ref}>
      {controller.growIdentityColumn ? (
        <span
          aria-hidden
          className="pointer-events-none invisible absolute start-0 h-0"
          ref={hierarchyInsetRef}
          style={{ width: artifactLeadTrack(0, true, hierarchyView.maxLevels) }}
        />
      ) : null}
      {grid}
    </div>
  ) : (
    grid
  );
}

function useArtifactListGridTree(
  controller: ArtifactListShellController,
  enabled: boolean,
  baseGridTemplateColumns: string
) {
  const { hierarchyView, manualOrderingActive, moveArtifactManually } =
    controller;
  const ref = useRef<HTMLDivElement>(null);
  const children = useMemo(() => {
    if (!enabled) {
      return undefined;
    }
    const byParentId = new Map<string, GenericArtifact[]>();
    const rows = flattenVisibleArtifactHierarchy(
      buildArtifactHierarchyForest(hierarchyView.collectionArtifacts),
      artifactParentIds(hierarchyView.collectionArtifacts),
      hierarchyView.maxLevels
    );
    for (const row of rows) {
      const parentId = row.artifact.parentArtifactId;
      if (row.depth === 0 || !parentId) {
        continue;
      }
      const siblings = byParentId.get(parentId) ?? [];
      siblings.push(row.artifact);
      byParentId.set(parentId, siblings);
    }
    return byParentId;
  }, [enabled, hierarchyView.collectionArtifacts, hierarchyView.maxLevels]);
  const gridTemplateColumns = enabled
    ? baseGridTemplateColumns.replace(
        `${GRID_TABLE_V2_FAVORITE_TRACK} ${artifactLeadTrack(controller.artifactColumnWidth, controller.artifactColumnWidthFixed || !controller.growIdentityColumn)}`,
        `${GRID_TABLE_V2_FAVORITE_TRACK} ${artifactLeadTrack(controller.artifactColumnWidth, controller.artifactColumnWidthFixed || !controller.growIdentityColumn, hierarchyView.maxLevels)}`
      )
    : baseGridTemplateColumns;
  const focusRowHandle = (artifactId: string) => {
    const targetRow = Array.from(
      ref.current?.querySelectorAll<HTMLElement>("[data-grid-row]") ?? []
    ).find((row) => row.dataset.gridRowId === artifactId);
    targetRow
      ?.querySelector<HTMLButtonElement>("[data-grid-row-drag-handle]")
      ?.focus();
  };
  const moveInsideFromKeyboard = (artifactId: string) => {
    const target = artifactManualMoveTarget(
      hierarchyView.rows,
      artifactId,
      "in"
    );
    if (!target) {
      return;
    }
    focusRowHandle(target.targetId);
    moveArtifactManually(artifactId, "in");
  };
  const renderReorderControl = (artifact: GenericArtifact) =>
    enabled && manualOrderingActive ? (
      <ArtifactHierarchyControls
        artifact={artifact}
        onMoveDown={() => moveArtifactManually(artifact.id, "down")}
        onMoveIn={() => moveInsideFromKeyboard(artifact.id)}
        onMoveOut={() => moveArtifactManually(artifact.id, "out")}
        onMoveUp={() => moveArtifactManually(artifact.id, "up")}
      />
    ) : null;
  return {
    children,
    focusRowHandle,
    gridTemplateColumns,
    ref,
    renderReorderControl,
  };
}

function renderArtifactGridCell(
  controller: ArtifactListShellController,
  columnId: string,
  artifact: GenericArtifact
) {
  if (controller.host?.renderCell) {
    return controller.host.renderCell(columnId, artifact);
  }
  return (
    controller.extensionColumns
      .find((column) => column.id === columnId)
      ?.renderCell(artifact) ??
    renderGenericArtifactCell(
      columnId,
      artifact,
      controller.customFields,
      controller.artifacts,
      controller.updateArtifact
    )
  );
}

function artifactAppendContent(
  host: ArtifactListHostRendering | undefined,
  gridTemplateColumns?: string,
  columnIds?: readonly string[],
  columnTracks?: ReturnType<typeof resolveGridColumnTracks>
) {
  if (host?.loadingRowsLabel !== undefined) {
    return (
      <PagedListLoading
        columnIds={columnIds}
        columnTracks={columnTracks}
        gridTemplateColumns={gridTemplateColumns}
        label={host.loadingRowsSilent ? undefined : host.loadingRowsLabel}
      />
    );
  }
  const source = host?.pagedSource;
  if (pagedListLoadsUnderCells(source)) {
    return null;
  }
  if (pagedListAppendsEndLoading(source)) {
    return (
      <PagedListLoading
        columnIds={columnIds}
        columnTracks={columnTracks}
        gridTemplateColumns={gridTemplateColumns}
        label={source.loadingLabel}
      />
    );
  }
  return host?.appendLoading;
}

/** Resolve the rendered track and its CSS tree inset before converting resize requests to saved widths. */
function useRenderedLeadingResizeGeometry(
  controller: Pick<
    ArtifactListShellController,
    "artifactColumnWidthFixed" | "growIdentityColumn" | "listResultsRef"
  >,
  hierarchyInsetRef: RefObject<HTMLSpanElement | null>
) {
  const [geometry, setGeometry] = useState<{
    width: number | null;
    hierarchyInset: number;
  }>();
  useIsomorphicLayoutEffect(() => {
    if (!controller.growIdentityColumn) {
      return;
    }
    const root = controller.listResultsRef.current;
    if (!root) {
      return;
    }
    const inset = hierarchyInsetRef.current;
    const cell = controller.artifactColumnWidthFixed
      ? null
      : root.querySelector<HTMLElement>(
          `[role="columnheader"][data-column-id="${LEADING_COLUMN_DATA_ID}"]`
        );
    const measure = () => {
      const rendered = cell?.getBoundingClientRect().width;
      const width =
        rendered && Number.isFinite(rendered) && rendered > 0
          ? Math.ceil(rendered)
          : null;
      const hierarchyInset = inset?.getBoundingClientRect().width ?? 0;
      setGeometry((current) =>
        current?.width === width && current.hierarchyInset === hierarchyInset
          ? current
          : { width, hierarchyInset }
      );
    };
    measure();
    if (typeof globalThis.ResizeObserver === "undefined") {
      return;
    }
    const observer = new globalThis.ResizeObserver(measure);
    observer.observe(cell ?? root);
    if (inset) {
      observer.observe(inset);
    }
    return () => observer.disconnect();
  });
  return geometry;
}

/** ISS-13431 hides the drag handle below the breakpoint on the compact Project tree. */
function artifactListDragAvailable(
  host: ArtifactListHostRendering | undefined,
  viewportWidth: number | null
): boolean {
  if (host?.rowPlacement?.enabled !== true) {
    return false;
  }
  const compactTree =
    host.hierarchyGrid === true && host.compactTreeLead === true;
  return (
    !compactTree ||
    viewportWidth === null ||
    viewportWidth >= CARD_FALLBACK_BREAKPOINT
  );
}

function isGroupDropOffered(
  groupBy: string,
  secondaryGroupBy: string,
  statusEditable: boolean,
  canGroupDropField: ((field: string) => boolean) | undefined
): boolean {
  const writable = (field: string) => canGroupDropField?.(field) ?? true;
  return !(
    groupBy === "none" ||
    (groupBy === "status" && !statusEditable) ||
    (secondaryGroupBy === "status" && !statusEditable) ||
    !writable(groupBy) ||
    (secondaryGroupBy !== "none" && !writable(secondaryGroupBy))
  );
}

/** The skeleton tracks the shell grid draws: Name, then each data column. */
function artifactListLoadingColumns(controller: ArtifactListShellController) {
  const { gridColumns } = controller;
  return {
    columnIds: [
      LEAD_CELL_COLUMN_KEY,
      ...gridColumns.map((column) => column.id),
    ],
    columnTracks: resolveGridColumnTracks({
      dataColumnCount: gridColumns.length,
      hasLeadingUtility: true,
      hasTrailingTrack:
        ARTIFACT_LIST_GRID_CAPABILITIES.trailingHeader(controller) !==
        undefined,
    }),
  };
}

/**
 * ISS-14493 IL-2: a first load renders outside the grid, so the skeleton takes
 * the grid's tracks and its one-column state from here, resolved the way the
 * grid resolves them, and the list does not change shape when rows arrive.
 */
function ArtifactListLoadingLayout({
  children,
  controller,
}: Readonly<{ children: ReactNode; controller: ArtifactListShellController }>) {
  const viewportWidth = useViewportWidth();
  const isNarrowViewport = useMediaQuery(GRID_TABLE_V2_NARROW_VIEWPORT_QUERY);
  const { columnLayout, gridColumns } = controller;
  const mode =
    viewportWidth !== null && viewportWidth < CARD_FALLBACK_BREAKPOINT
      ? "compact"
      : "auto";
  return (
    <PagedListLoadingLayoutProvider
      value={{
        ...artifactListLoadingColumns(controller),
        gridTemplateColumns: columnLayout.gridTemplateColumns,
        narrow: isGridTableV2NarrowMode(
          mode,
          isNarrowViewport,
          gridColumns.length
        ),
      }}
    >
      {children}
    </PagedListLoadingLayoutProvider>
  );
}
