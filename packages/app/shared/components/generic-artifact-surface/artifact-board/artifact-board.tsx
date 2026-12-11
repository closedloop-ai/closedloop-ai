"use client";

import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import {
  PagedListLoading,
  PagedListLoadingCompactProvider,
} from "@repo/app/shared/components/paged-list-loading";
import { nearEndOfList } from "@repo/app/shared/lib/list-near-end";
import {
  DragPreviewChip,
  type DragPreviewChipProps,
  followDragPreview,
} from "@repo/design-system/components/ui/drag-preview-chip";
import { KanbanColumn } from "@repo/design-system/components/ui/layout/kanban-board";
import {
  sortableSubtreeAnnouncementData,
  sortableSubtreeAnnouncementLabel,
  sortableSubtreeAnnouncements,
} from "@repo/design-system/components/ui/sortable-subtree";
import { cn } from "@repo/design-system/lib/utils";
import { isRecord } from "@repo/lib/harness/type-guards";
import { Loader2Icon } from "lucide-react";
import {
  type FocusEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ARTIFACT_BOARD_LANE_WIDTH_CLASS,
  ArtifactBoardCard,
} from "./artifact-board-card";
import { useArtifactBoardSensors } from "./artifact-board-dnd";
import {
  ARTIFACT_BOARD_LABEL,
  ArtifactBoardDropPosition,
  type ArtifactBoardFieldDefinition,
  type ArtifactBoardItem,
  type ArtifactBoardLane,
  type ArtifactBoardMove,
  type ArtifactBoardMoveTarget,
  ArtifactBoardMutationState,
  type ArtifactBoardRenderers,
  type ArtifactBoardSelectionIntent as ArtifactBoardSelectionIntentValue,
  artifactBoardMoveRootIds,
  visibleArtifactBoardFields,
} from "./artifact-board-model";
import { artifactBoardPinnedIds } from "./artifact-board-virtualization";
import {
  ArtifactBoardCardWindow,
  ArtifactBoardLaneWindow,
} from "./artifact-board-virtualized";

export type ArtifactBoardFeedback =
  | { state: typeof ArtifactBoardMutationState.Idle }
  | { label: string; state: typeof ArtifactBoardMutationState.Pending }
  | { content: ReactNode; state: typeof ArtifactBoardMutationState.Error };

export type ArtifactBoardProps = ArtifactBoardRenderers & {
  canMoveItem?: (item: ArtifactBoardItem) => boolean;
  canMoveItemToTarget?: (
    item: ArtifactBoardItem,
    target: ArtifactBoardMoveTarget
  ) => boolean;
  fields: readonly ArtifactBoardFieldDefinition[];
  feedback: ArtifactBoardFeedback;
  getDropTargetLabel: (target: ArtifactBoardMoveTarget) => string;
  items: readonly ArtifactBoardItem[];
  laneLoadingLabel?: string;
  lanes: readonly ArtifactBoardLane[];
  loadLanePagesOnMount?: boolean;
  onMove: (move: ArtifactBoardMove) => void;
  onLaneNearEnd?: (laneId: string) => void;
  onMoveRejected?: (
    item: ArtifactBoardItem,
    target: ArtifactBoardMoveTarget
  ) => void;
  onOpen: (item: ArtifactBoardItem) => void;
  onSelectionChange: (
    itemId: string,
    intent: ArtifactBoardSelectionIntentValue
  ) => void;
  primaryGroupFieldId: string;
  secondaryGroupFieldId: string | null;
  selectedIds: readonly string[];
  visibleFieldIds: readonly string[];
};

export function ArtifactBoard({
  canMoveItem = () => true,
  canMoveItemToTarget = () => true,
  feedback,
  fields,
  getDropTargetLabel,
  items,
  laneLoadingLabel,
  lanes,
  loadLanePagesOnMount = false,
  onMove,
  onLaneNearEnd,
  onMoveRejected,
  onOpen,
  onSelectionChange,
  primaryGroupFieldId,
  renderActions,
  renderField,
  renderTitle,
  renderTypeIcon,
  secondaryGroupFieldId,
  selectedIds,
  visibleFieldIds,
}: Readonly<ArtifactBoardProps>) {
  const [activeRootId, setActiveRootId] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] =
    useState<ArtifactBoardMoveTarget | null>(null);
  const [focusedRootId, setFocusedRootId] = useState<string | null>(null);
  const dragPreviewStart = useRef<DragPreviewChipProps | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreviewChipProps | null>(
    null
  );
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );
  const visibleFields = useMemo(
    () =>
      visibleArtifactBoardFields(
        fields,
        new Set(visibleFieldIds),
        primaryGroupFieldId,
        secondaryGroupFieldId
      ),
    [fields, primaryGroupFieldId, secondaryGroupFieldId, visibleFieldIds]
  );
  const sensors = useArtifactBoardSensors();
  const activeItem = activeRootId ? itemById.get(activeRootId) : undefined;
  const typeGrouped =
    primaryGroupFieldId === "type" || secondaryGroupFieldId === "type";
  const dragDisabled = feedback.state === ArtifactBoardMutationState.Pending;
  const pinnedRootIds = useMemo(() => {
    return artifactBoardPinnedIds({
      activeRootId,
      destinationRootId: activeTarget?.referenceRootId,
      focusedRootId,
      selectedIds,
    });
  }, [activeRootId, activeTarget?.referenceRootId, focusedRootId, selectedIds]);
  const pinnedLaneIds = useMemo(() => {
    const pinned = new Set<string>();
    if (activeTarget) {
      pinned.add(activeTarget.laneId);
    }
    for (const lane of lanes) {
      if (lane.rootIds.some((id) => pinnedRootIds.has(id))) {
        pinned.add(lane.id);
      }
    }
    return pinned;
  }, [activeTarget, lanes, pinnedRootIds]);
  const rootPositionById = useMemo(
    () =>
      new Map(
        lanes
          .flatMap((lane) => lane.rootIds)
          .map((id, index) => [id, index + 1])
      ),
    [lanes]
  );

  const moveFromRoot = (activeId: string, target: ArtifactBoardMoveTarget) => {
    const item = itemById.get(activeId);
    if (!(item && canMoveItem(item))) {
      return;
    }
    if (!canMoveItemToTarget(item, target)) {
      onMoveRejected?.(item, target);
      return;
    }
    onMove({
      rootIds: artifactBoardMoveRootIds(items, item.rootId, selectedIdSet),
      sourceLaneId: item.laneId,
      target,
    });
  };

  const handleDragStart = (event: DragStartEvent) => {
    const activeId = String(event.active.id);
    setActiveRootId(activeId);
    const item = itemById.get(activeId);
    const start = item ? pointerDragPreview(event, item.title) : null;
    const preview =
      start && item
        ? {
            ...start,
            count: artifactBoardMoveRootIds(items, item.rootId, selectedIdSet)
              .length,
          }
        : null;
    dragPreviewStart.current = preview;
    setDragPreview(preview);
  };
  const handleDragMove = (event: DragMoveEvent) => {
    const start = dragPreviewStart.current;
    if (start) {
      setDragPreview({ ...start, ...followDragPreview(start, event.delta) });
    }
  };
  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    dragPreviewStart.current = null;
    setDragPreview(null);
    setActiveRootId(null);
    setActiveTarget(null);
    const target = resolveArtifactBoardMoveTarget(
      event.over?.data.current?.target
    );
    if (target) {
      moveFromRoot(activeId, target);
    }
  };
  const handleDragOver = (event: DragOverEvent) => {
    const target = resolveArtifactBoardMoveTarget(
      event.over?.data.current?.target
    );
    setActiveTarget((current) =>
      artifactBoardTargetsEqual(current, target) ? current : target
    );
  };
  const handleFocusCapture = (event: FocusEvent<HTMLFieldSetElement>) => {
    const card = (event.target as Element).closest<HTMLElement>(
      "[data-artifact-board-card]"
    );
    setFocusedRootId(card?.dataset.artifactBoardCard ?? null);
  };
  const handleBlurCapture = (event: FocusEvent<HTMLFieldSetElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFocusedRootId(null);
    }
  };

  return (
    <fieldset
      aria-label={ARTIFACT_BOARD_LABEL}
      className="m-0 flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0"
      data-artifact-board
      onBlurCapture={handleBlurCapture}
      onFocusCapture={handleFocusCapture}
    >
      <ArtifactBoardFeedbackBanner feedback={feedback} />
      <DndContext
        accessibility={{ announcements: ARTIFACT_BOARD_ANNOUNCEMENTS }}
        autoScroll
        onDragCancel={() => {
          dragPreviewStart.current = null;
          setDragPreview(null);
          setActiveRootId(null);
          setActiveTarget(null);
        }}
        onDragEnd={handleDragEnd}
        onDragMove={handleDragMove}
        onDragOver={handleDragOver}
        onDragStart={handleDragStart}
        sensors={sensors}
      >
        <ArtifactBoardLaneWindow
          lanes={lanes}
          pinnedLaneIds={pinnedLaneIds}
          renderLane={(lane, laneIndex) => {
            const roots = lane.rootIds
              .map((id) => itemById.get(id))
              .filter(isArtifactBoardRoot);
            return (
              <ArtifactBoardLaneColumn
                activeItem={activeItem}
                canMoveItem={canMoveItem}
                canMoveItemToTarget={canMoveItemToTarget}
                dragDisabled={dragDisabled}
                fields={visibleFields}
                getDropTargetLabel={getDropTargetLabel}
                key={lane.id}
                lane={lane}
                laneIndex={laneIndex}
                laneLoadingLabel={laneLoadingLabel}
                loadLanePagesOnMount={loadLanePagesOnMount}
                onLaneNearEnd={onLaneNearEnd}
                onMoveFromRoot={moveFromRoot}
                onOpen={onOpen}
                onSelectionChange={onSelectionChange}
                pinnedRootIds={pinnedRootIds}
                renderActions={renderActions}
                renderField={renderField}
                renderTitle={renderTitle}
                renderTypeIcon={typeGrouped ? undefined : renderTypeIcon}
                rootPositionById={rootPositionById}
                roots={roots}
                selectedIds={selectedIdSet}
                totalLaneCount={lanes.length}
                totalRootCount={rootPositionById.size}
              />
            );
          }}
        />
        {dragPreview
          ? createPortal(
              <DragPreviewChip {...dragPreview} />,
              globalThis.document.body
            )
          : null}
      </DndContext>
    </fieldset>
  );
}

type ArtifactBoardLaneColumnProps = ArtifactBoardRenderers & {
  activeItem: ArtifactBoardItem | undefined;
  canMoveItem: NonNullable<ArtifactBoardProps["canMoveItem"]>;
  canMoveItemToTarget: NonNullable<ArtifactBoardProps["canMoveItemToTarget"]>;
  dragDisabled: boolean;
  fields: readonly ArtifactBoardFieldDefinition[];
  getDropTargetLabel: ArtifactBoardProps["getDropTargetLabel"];
  lane: ArtifactBoardLane;
  laneIndex: number;
  laneLoadingLabel: string | undefined;
  loadLanePagesOnMount: boolean;
  onMoveFromRoot: (rootId: string, target: ArtifactBoardMoveTarget) => void;
  onLaneNearEnd?: (laneId: string) => void;
  onOpen: ArtifactBoardProps["onOpen"];
  onSelectionChange: ArtifactBoardProps["onSelectionChange"];
  roots: readonly ArtifactBoardItem[];
  rootPositionById: ReadonlyMap<string, number>;
  pinnedRootIds: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
  totalLaneCount: number;
  totalRootCount: number;
};

function ArtifactBoardLaneColumn({
  activeItem,
  canMoveItem,
  canMoveItemToTarget,
  dragDisabled,
  fields,
  getDropTargetLabel,
  lane,
  laneIndex,
  laneLoadingLabel,
  loadLanePagesOnMount,
  onMoveFromRoot,
  onLaneNearEnd,
  onOpen,
  onSelectionChange,
  renderActions,
  renderField,
  renderTitle,
  renderTypeIcon,
  roots,
  rootPositionById,
  pinnedRootIds,
  selectedIds,
  totalLaneCount,
  totalRootCount,
}: Readonly<ArtifactBoardLaneColumnProps>) {
  const onLaneNearEndRef = useRef(onLaneNearEnd);
  onLaneNearEndRef.current = onLaneNearEnd;
  const loadLanePage = useCallback(() => {
    onLaneNearEndRef.current?.(lane.id);
  }, [lane.id]);
  const pendingLabel = pendingLaneLoadingLabel(
    lane,
    roots.length,
    laneLoadingLabel
  );
  const dropSlot = (
    <ArtifactBoardDropSlot
      cardShaped={roots.length === 0 && pendingLabel === undefined}
      disabled={
        activeItem
          ? !canMoveItemToTarget(activeItem, {
              laneId: lane.id,
              position: ArtifactBoardDropPosition.End,
            })
          : false
      }
      fillRemaining
      getDropTargetLabel={getDropTargetLabel}
      target={{ laneId: lane.id, position: ArtifactBoardDropPosition.End }}
    />
  );
  const endSlot =
    pendingLabel === undefined ? (
      dropSlot
    ) : (
      <>
        <PagedListLoadingCompactProvider value={true}>
          <PagedListLoading label={pendingLabel} />
        </PagedListLoadingCompactProvider>
        {dropSlot}
      </>
    );
  return (
    <fieldset
      aria-label={lane.label}
      className="contents"
      data-artifact-board-lane={lane.id}
      data-artifact-board-lane-position={`${laneIndex + 1}/${totalLaneCount}`}
      onScrollCapture={(event) => {
        const target = event.target;
        if (
          onLaneNearEnd &&
          target instanceof globalThis.HTMLElement &&
          nearEndOfList(target)
        ) {
          onLaneNearEnd(lane.id);
        }
      }}
    >
      <legend className="sr-only">{lane.label}</legend>
      {lane.collapsed ? (
        <KanbanColumn
          bodyClassName="flex flex-col gap-0 bg-muted/40"
          className={cn(
            "h-full max-h-svh rounded-md bg-muted/30 shadow-none",
            ARTIFACT_BOARD_LANE_WIDTH_CLASS
          )}
          count={lane.count === null ? undefined : (lane.count ?? roots.length)}
          headerClassName="min-h-8"
          title={lane.label}
          trailing={lane.header}
        />
      ) : (
        <ArtifactBoardCardWindow
          autoLoadRemaining={
            loadLanePagesOnMount &&
            typeof lane.count === "number" &&
            lane.count > roots.length
          }
          endSlot={endSlot}
          onNearEnd={loadLanePage}
          pinnedRootIds={pinnedRootIds}
          renderColumn={(children, bodyRef) => (
            <KanbanColumn
              bodyClassName="flex flex-col gap-0 bg-muted/40"
              bodyRef={bodyRef}
              className={cn(
                "h-full max-h-svh rounded-md bg-muted/30 shadow-none",
                ARTIFACT_BOARD_LANE_WIDTH_CLASS
              )}
              count={
                lane.count === null ? undefined : (lane.count ?? roots.length)
              }
              headerClassName="min-h-8"
              title={lane.label}
              trailing={lane.header}
            >
              {children}
            </KanbanColumn>
          )}
          renderRoot={(item) => (
            <ArtifactBoardDraggableCard
              activeItem={activeItem}
              canMoveItemToTarget={canMoveItemToTarget}
              disabled={dragDisabled}
              fields={fields}
              getDropTargetLabel={getDropTargetLabel}
              item={item}
              itemMoveDisabled={!canMoveItem(item)}
              key={item.id}
              laneId={lane.id}
              onMoveFromRoot={onMoveFromRoot}
              onOpen={onOpen}
              onSelectionChange={onSelectionChange}
              positionInSet={rootPositionById.get(item.id)}
              renderActions={renderActions}
              renderField={renderField}
              renderTitle={renderTitle}
              renderTypeIcon={renderTypeIcon}
              selected={selectedIds.has(item.id)}
              setSize={totalRootCount}
            />
          )}
          roots={roots}
        />
      )}
    </fieldset>
  );
}

type ArtifactBoardDraggableCardProps = ArtifactBoardRenderers & {
  activeItem: ArtifactBoardItem | undefined;
  canMoveItemToTarget: NonNullable<ArtifactBoardProps["canMoveItemToTarget"]>;
  disabled: boolean;
  fields: readonly ArtifactBoardFieldDefinition[];
  getDropTargetLabel: ArtifactBoardProps["getDropTargetLabel"];
  item: ArtifactBoardItem;
  itemMoveDisabled: boolean;
  laneId: string;
  onMoveFromRoot: (rootId: string, target: ArtifactBoardMoveTarget) => void;
  onOpen: ArtifactBoardProps["onOpen"];
  onSelectionChange: ArtifactBoardProps["onSelectionChange"];
  selected: boolean;
  positionInSet: number | undefined;
  setSize: number;
};

function ArtifactBoardDraggableCard({
  activeItem,
  canMoveItemToTarget,
  disabled,
  fields,
  getDropTargetLabel,
  item,
  itemMoveDisabled,
  laneId,
  onMoveFromRoot,
  onOpen,
  onSelectionChange,
  renderActions,
  renderField,
  renderTitle,
  renderTypeIcon,
  selected,
  positionInSet,
  setSize,
}: Readonly<ArtifactBoardDraggableCardProps>) {
  const { active, listeners, setNodeRef } = useDraggable({
    data: sortableSubtreeAnnouncementData(item.title.trim() || item.slug),
    disabled: disabled || itemMoveDisabled,
    id: item.id,
  });
  const isDragging = active?.id === item.id;
  return (
    <>
      <ArtifactBoardDropSlot
        disabled={
          activeItem
            ? !canMoveItemToTarget(activeItem, {
                laneId,
                position: ArtifactBoardDropPosition.Before,
                referenceRootId: item.id,
              })
            : false
        }
        getDropTargetLabel={getDropTargetLabel}
        target={{
          laneId,
          position: ArtifactBoardDropPosition.Before,
          referenceRootId: item.id,
        }}
      />
      <div
        className={cn(
          "touch-pan-y",
          isDragging && "rounded-md ring-2 ring-primary/60"
        )}
        data-artifact-board-drag-disabled={
          disabled || itemMoveDisabled || undefined
        }
        data-artifact-board-drag-source={item.id}
        ref={setNodeRef}
        {...listeners}
        tabIndex={-1}
      >
        <ArtifactBoardCard
          fields={fields}
          item={item}
          onMove={(target) => onMoveFromRoot(item.id, target)}
          onOpen={onOpen}
          onSelect={(selectedItem, intent) =>
            onSelectionChange(selectedItem.id, intent)
          }
          positionInSet={positionInSet}
          renderActions={renderActions}
          renderField={renderField}
          renderTitle={renderTitle}
          renderTypeIcon={renderTypeIcon}
          selected={selected}
          setSize={setSize}
        />
      </div>
      <ArtifactBoardDropSlot
        disabled={
          activeItem
            ? !canMoveItemToTarget(activeItem, {
                laneId,
                position: ArtifactBoardDropPosition.After,
                referenceRootId: item.id,
              })
            : false
        }
        getDropTargetLabel={getDropTargetLabel}
        target={{
          laneId,
          position: ArtifactBoardDropPosition.After,
          referenceRootId: item.id,
        }}
      />
    </>
  );
}

function ArtifactBoardDropSlot({
  cardShaped = false,
  disabled = false,
  fillRemaining = false,
  getDropTargetLabel,
  target,
}: Readonly<{
  cardShaped?: boolean;
  disabled?: boolean;
  fillRemaining?: boolean;
  getDropTargetLabel: ArtifactBoardProps["getDropTargetLabel"];
  target: ArtifactBoardMoveTarget;
}>) {
  const label = getDropTargetLabel(target);
  const { isOver, setNodeRef } = useDroppable({
    data: { ...sortableSubtreeAnnouncementData(label), target },
    id: dropTargetId(target),
  });
  return (
    <div
      aria-disabled={disabled || undefined}
      className={cn(
        "relative shrink-0 rounded-md",
        fillRemaining && "grow",
        cardShaped ? "min-h-34 border border-dashed" : "min-h-2",
        isOver &&
          !disabled &&
          (cardShaped
            ? "border-primary bg-primary/8"
            : "before:absolute before:inset-x-0 before:top-0 before:h-1 before:rounded before:bg-primary")
      )}
      data-artifact-board-drop-disabled={disabled || undefined}
      data-artifact-board-drop-label={label}
      data-artifact-board-drop-target={dropTargetId(target)}
      ref={setNodeRef}
    />
  );
}

function ArtifactBoardFeedbackBanner({
  feedback,
}: Readonly<{ feedback: ArtifactBoardFeedback }>) {
  switch (feedback.state) {
    case ArtifactBoardMutationState.Idle:
      return null;
    case ArtifactBoardMutationState.Pending:
      return (
        <div
          className="flex items-center gap-2 border-b px-4 py-2 text-muted-foreground text-sm"
          role="status"
        >
          <Loader2Icon className="size-4 animate-spin" />
          {feedback.label}
        </div>
      );
    case ArtifactBoardMutationState.Error:
      return (
        <div
          className="border-b px-4 py-2 text-destructive text-sm"
          role="alert"
        >
          {feedback.content}
        </div>
      );
    default:
      return exhaustiveArtifactBoardMutationState(feedback);
  }
}

function resolveArtifactBoardMoveTarget(
  value: unknown
): ArtifactBoardMoveTarget | null {
  if (!(isRecord(value) && typeof value.laneId === "string")) {
    return null;
  }
  if (
    value.position !== ArtifactBoardDropPosition.After &&
    value.position !== ArtifactBoardDropPosition.Before &&
    value.position !== ArtifactBoardDropPosition.End
  ) {
    return null;
  }
  if (
    (value.position === ArtifactBoardDropPosition.After ||
      value.position === ArtifactBoardDropPosition.Before) &&
    typeof value.referenceRootId !== "string"
  ) {
    return null;
  }
  return {
    laneId: value.laneId,
    position: value.position,
    ...(typeof value.referenceRootId === "string"
      ? { referenceRootId: value.referenceRootId }
      : {}),
  };
}

function dropTargetId(target: ArtifactBoardMoveTarget) {
  return [
    "artifact-board-drop",
    target.laneId,
    target.position,
    target.referenceRootId ?? "lane",
  ].join(":");
}

function isArtifactBoardRoot(
  item: ArtifactBoardItem | undefined
): item is ArtifactBoardItem {
  return item !== undefined && item.rootId === item.id;
}

function exhaustiveArtifactBoardMutationState(state: never): never {
  return state;
}

function artifactBoardTargetsEqual(
  left: ArtifactBoardMoveTarget | null,
  right: ArtifactBoardMoveTarget | null
): boolean {
  return (
    left?.laneId === right?.laneId &&
    left?.position === right?.position &&
    left?.referenceRootId === right?.referenceRootId
  );
}

function pointerDragPreview(
  event: DragStartEvent,
  label: string
): DragPreviewChipProps | null {
  const activator = event.activatorEvent;
  let point: { x: number; y: number } | null = null;
  if (activator instanceof globalThis.MouseEvent) {
    point = { x: activator.clientX, y: activator.clientY };
  } else if (
    typeof globalThis.TouchEvent === "function" &&
    activator instanceof globalThis.TouchEvent
  ) {
    const touch = activator.touches[0] ?? activator.changedTouches[0];
    point = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }
  if (point === null) {
    return null;
  }
  const sourceElement = Array.from(
    globalThis.document.querySelectorAll<HTMLElement>(
      "[data-artifact-board-drag-source]"
    )
  ).find(
    (candidate) =>
      candidate.dataset.artifactBoardDragSource === String(event.active.id)
  );
  if (!sourceElement) {
    return null;
  }
  return { label, sourceElement, ...point };
}

const ARTIFACT_BOARD_ANNOUNCEMENTS: Announcements = {
  ...sortableSubtreeAnnouncements,
  onDragEnd: ({ active, over }) => {
    const activeLabel = sortableSubtreeAnnouncementLabel(active);
    if (!activeLabel) {
      return undefined;
    }
    const overLabel = sortableSubtreeAnnouncementLabel(over);
    return overLabel
      ? `Draggable item ${activeLabel} was dropped over droppable area ${overLabel}.`
      : `Draggable item ${activeLabel} was dropped.`;
  },
};

function pendingLaneLoadingLabel(
  lane: ArtifactBoardLane,
  loadedRootCount: number,
  laneLoadingLabel: string | undefined
): string | undefined {
  return loadedRootCount === 0 &&
    typeof lane.count === "number" &&
    lane.count > 0
    ? laneLoadingLabel
    : undefined;
}
