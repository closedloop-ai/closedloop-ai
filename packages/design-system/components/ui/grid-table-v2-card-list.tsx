"use client";

import { GroupSectionHeader } from "@closedloop-ai/design-system/components/ui/group-section-header";
import { isInteractiveRowClickTarget } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import type { GridGroupDropHandlers } from "@closedloop-ai/design-system/lib/grid-table-v2-group-drop";
import {
  buildSubgroupKey,
  resolveGroupCount,
} from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2Mode,
  GridTableV2Props,
} from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { CARD_FALLBACK_BREAKPOINT } from "@closedloop-ai/design-system/lib/column-order";
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { CHIP_FOCUS_RING_CLASS } from "./chip";
import { GridTableV2TreeLead } from "./grid-table-v2-tree-lead";
import { ReplayBlockedGroup } from "./replay-blocked-group";
import type { RowContextMenu } from "./row-context-menu";














export function GridTableV2CardList<T>({
  afterGroupNodes,
  afterRowsNode,
  beginSiblingWalk,
  collapsedGroups,
  groupDropHandlers,
  groupIcon,
  groups,
  renderCardItem,
  showGroupCounts,
  toggleGroup,
  ungroupedRows,
}: {
  afterGroupNodes: Map<string, ReactNode>;
  afterRowsNode: ReactNode;









  beginSiblingWalk: () => (items: readonly T[]) => GridRenderRow<T>[];
  collapsedGroups: ReadonlySet<string>;
  groupDropHandlers: (
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => GridGroupDropHandlers;
  groupIcon: ReactNode;
  groups?: GridTableV2Group<T>[];
  renderCardItem: (row: GridRenderRow<T>) => ReactNode;
  showGroupCounts: boolean;
  toggleGroup: (key: string) => void;
  ungroupedRows: GridRenderRow<T>[];
}) {
  const expandSiblings = beginSiblingWalk();
  if (!groups) {
    return (
      <div className="flex flex-col gap-3 p-3" {...SESSION_REPLAY_BLOCK_PROPS}>
        {ungroupedRows.map(renderCardItem)}
        {afterRowsNode}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 p-3">
      {groups.map((group) => {
        const isOpen = !collapsedGroups.has(group.key);
        return (
          <div
            className="flex flex-col gap-3"
            data-grid-cell-id={
              group.subgroups === undefined
                ? JSON.stringify([group.key, null])
                : undefined
            }
            key={group.key}
          >
            <GroupSectionHeader
              count={resolveGroupCount(group, showGroupCounts)}
              icon={group.icon ?? groupIcon}
              isContinued={group.isContinued}
              isOpen={isOpen}
              label={group.label}
              onToggle={() => toggleGroup(group.key)}
            />
            {isOpen && group.subgroups
              ? group.subgroups.map((subgroup) => {
                  const subgroupKey = buildSubgroupKey(group.key, subgroup.key);
                  const subgroupOpen = !collapsedGroups.has(subgroupKey);
                  return (
                    <CardSubgroup
                      group={group}
                      groupDropHandlers={groupDropHandlers}
                      groupIcon={groupIcon}
                      isOpen={subgroupOpen}
                      key={subgroupKey}
                      showGroupCounts={showGroupCounts}
                      subgroup={subgroup}
                      subgroupKey={subgroupKey}
                      toggleGroup={toggleGroup}
                    >
                      {subgroupOpen ? (
                        <ReplayBlockedGroup className="flex flex-col gap-3">
                          {expandSiblings(subgroup.items).map(renderCardItem)}
                          {afterGroupNodes.get(subgroupKey)}
                        </ReplayBlockedGroup>
                      ) : null}
                    </CardSubgroup>
                  );
                })
              : null}
            {isOpen ? (
              <ReplayBlockedGroup className="flex flex-col gap-3">
                {group.subgroups
                  ? null
                  : expandSiblings(group.items).map(renderCardItem)}
                {afterGroupNodes.get(group.key)}
              </ReplayBlockedGroup>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}








export function GridTableV2CardItem<T>({
  afterNode,
  collapseLabel,
  columns,
  expandLabel,
  onToggleExpanded,
  render,
  row: { item, rowId, tree },
  rowContextMenu,
  selection,
}: {
  afterNode: ReactNode;
  collapseLabel?: string;
  columns: readonly GridTableV2Column[];
  expandLabel?: string;
  onToggleExpanded: (rowId: string, expanded: boolean) => void;
  render?: (item: T, columns: readonly GridTableV2Column[]) => ReactNode;
  row: GridRenderRow<T>;
  rowContextMenu?: RowContextMenu<T>;

  selection?: GridTableV2CardSelection;
}) {
  const content = render?.(item, columns);
  const touch = useCardTouchSelection(selection);
  const card = selection ? (
    <div
      aria-label={selection.label}
      className={cn(
        "group/row rounded-xl pointer-coarse:select-none",
        CHIP_FOCUS_RING_CLASS,
        selection.selected &&
          "[&>[data-slot=card]]:border-primary/30 [&>[data-slot=card]]:bg-primary/10"
      )}
      data-grid-card-id={rowId}
      data-analytics-action="true"
      data-analytics-keyboard="true"
      data-analytics-label={selection.analyticsLabel}
      data-state={selection.selected ? "selected" : undefined}
      onClick={(event) => {
        if (
          event.target instanceof globalThis.Element &&
          isInteractiveRowClickTarget(event.target)
        ) {
          return;
        }
        touch.onClick(event, selection);
      }}
      onContextMenu={(event) => {
        touch.onContextMenu(event);
        rowContextMenu?.onRowContextMenu(item, event);
      }}
      onKeyDown={(event) => {
        if (shouldSelectGridCardFromKey(event)) {
          event.preventDefault();
          selection.onKeyboardSelect(event);
          return;
        }
        rowContextMenu?.onRowKeyDown(item, event);
      }}
      onPointerCancel={touch.endPress}
      onPointerDown={(event) => {
        rowContextMenu?.onRowPointerDown(event);
        touch.onPointerDown(event, selection);
      }}
      onPointerMove={touch.onPointerMove}
      onPointerUp={touch.endPress}
      role="group"
      tabIndex={0}
    >
      {content}
    </div>
  ) : (
    <div
      className="group/row"
      data-grid-card-id={rowId}
      {...rowContextMenu?.rowProps(item)}
    >
      {content}
    </div>
  );
  return (
    <Fragment key={rowId}>
      {tree === null ? (
        card
      ) : (






        <GridTableV2TreeLead
          className="items-start"
          collapseLabel={collapseLabel}



          declaresExpandedState
          expandLabel={expandLabel}
          onToggle={(expanded) => onToggleExpanded(rowId, expanded)}
          tree={tree}
        >
          {card}
        </GridTableV2TreeLead>
      )}
      {afterNode}
    </Fragment>
  );
}









function CardSubgroup<T>({
  children,
  group,
  groupDropHandlers,
  groupIcon,
  isOpen,
  showGroupCounts,
  subgroup,
  subgroupKey,
  toggleGroup,
}: {
  children: ReactNode;
  group: GridTableV2Group<T>;
  groupDropHandlers: (
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => GridGroupDropHandlers;
  groupIcon: ReactNode;
  isOpen: boolean;
  showGroupCounts: boolean;
  subgroup: GridTableV2Group<T>;
  subgroupKey: string;
  toggleGroup: (key: string) => void;
}) {
  return (
    <div
      className="ml-3 flex flex-col gap-3 border-l pl-3"
      data-grid-cell-id={JSON.stringify([group.key, subgroup.key])}
      {...groupDropHandlers(group, subgroup)}
    >
      <GroupSectionHeader
        className="rounded-md"
        count={resolveGroupCount(subgroup, showGroupCounts)}
        icon={subgroup.icon ?? groupIcon}
        isContinued={subgroup.isContinued}
        isOpen={isOpen}
        label={subgroup.label}
        onToggle={() => toggleGroup(subgroupKey)}
      />
      {children}
    </div>
  );
}


export function shouldSelectGridCardFromKey(event: {
  currentTarget: EventTarget | null;
  key: string;
  target: EventTarget | null;
}): boolean {
  return (
    (event.key === "Enter" || event.key === " ") &&
    event.target === event.currentTarget
  );
}


export function createGridTableV2CardRenderer<T>({
  analyticsLabel,
  afterNodes,
  collapseLabel,
  columns,
  expandLabel,
  getCardSelectionLabel,
  isRowSelected,
  onRowClick,
  onRowKeyboardNavigate,
  onRowSelectionToggle,
  onToggleExpanded,
  render,
  renderedItems,
  rowContextMenu,
}: {
  analyticsLabel?: string;
  afterNodes: ReadonlyMap<string, ReactNode>;
  collapseLabel?: string;
  columns: readonly GridTableV2Column[];
  expandLabel?: string;
  getCardSelectionLabel?: GridTableV2Props<T>["getCardSelectionLabel"];
  isRowSelected?: GridTableV2Props<T>["isRowSelected"];
  onRowClick?: GridTableV2Props<T>["onRowClick"];
  onRowKeyboardNavigate?: GridTableV2Props<T>["onRowKeyboardNavigate"];
  onRowSelectionToggle?: GridTableV2Props<T>["onRowSelectionToggle"];
  onToggleExpanded: (rowId: string, expanded: boolean) => void;
  render?: GridTableV2Props<T>["cardRender"];
  renderedItems: readonly T[];
  rowContextMenu?: RowContextMenu<T>;
}): (row: GridRenderRow<T>) => ReactNode {
  return (row) => {
    let selection: GridTableV2CardSelection | undefined;
    if (
      getCardSelectionLabel &&
      isRowSelected &&
      onRowClick &&
      onRowKeyboardNavigate
    ) {
      const selected = isRowSelected(row.item);
      selection = {
        analyticsLabel,
        label: getCardSelectionLabel(row.item, selected),
        onKeyboardSelect: (event) =>
          onRowKeyboardNavigate(row.item, event, renderedItems),
        onPointerSelect: (event) => onRowClick(row.item, event, renderedItems),
        onTouchToggle: onRowSelectionToggle
          ? () => onRowSelectionToggle(row.item)
          : undefined,
        selected,
      };
    }
    return (
      <GridTableV2CardItem
        afterNode={afterNodes.get(row.rowId)}
        collapseLabel={collapseLabel}
        columns={columns}
        expandLabel={expandLabel}
        key={row.rowId}
        onToggleExpanded={onToggleExpanded}
        render={render}
        row={row}
        rowContextMenu={rowContextMenu}
        selection={selection}
      />
    );
  };
}


export type GridTableV2CardSelection = {
  analyticsLabel?: string;
  label: string;
  onKeyboardSelect: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPointerSelect: (event: MouseEvent<HTMLDivElement>) => void;

  onTouchToggle?: () => void;
  selected: boolean;
};


export function isGridTableV2CardMode(
  mode: GridTableV2Mode,
  containerWidth: number
): boolean {
  return (
    mode === "compact" ||
    (mode === "auto" && containerWidth < CARD_FALLBACK_BREAKPOINT)
  );
}

const TOUCH_POINTER_TYPE = "touch";

const LONG_PRESS_MS = 500;

const LONG_PRESS_MOVE_TOLERANCE_PX = 10;






function useCardTouchSelection(selection?: GridTableV2CardSelection) {

  const pressPointerType = useRef<string | null>(null);
  const press = useRef<{
    timer: ReturnType<typeof setTimeout>;
    x: number;
    y: number;
  } | null>(null);
  const longPressFired = useRef(false);
  const latestSelection = useRef(selection);
  latestSelection.current = selection;

  const endPress = () => {
    if (press.current) {
      clearTimeout(press.current.timer);
      press.current = null;
    }
  };

  useEffect(() => endPress, []);

  return {
    endPress,
    onPointerDown: (
      event: PointerEvent<HTMLDivElement>,
      current: GridTableV2CardSelection
    ) => {
      pressPointerType.current = event.pointerType;
      longPressFired.current = false;
      endPress();
      if (
        event.pointerType !== TOUCH_POINTER_TYPE ||
        !current.onTouchToggle ||
        (event.target instanceof globalThis.Element &&
          isInteractiveRowClickTarget(event.target))
      ) {
        return;
      }
      press.current = {
        timer: setTimeout(() => {
          press.current = null;
          longPressFired.current = true;
          latestSelection.current?.onTouchToggle?.();
        }, LONG_PRESS_MS),
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const active = press.current;
      if (
        active &&
        Math.hypot(event.clientX - active.x, event.clientY - active.y) >
          LONG_PRESS_MOVE_TOLERANCE_PX
      ) {
        endPress();
      }
    },
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
      if (pressPointerType.current === TOUCH_POINTER_TYPE) {
        event.preventDefault();
      }
    },
    onClick: (
      event: MouseEvent<HTMLDivElement>,
      current: GridTableV2CardSelection
    ) => {
      if (longPressFired.current) {
        longPressFired.current = false;
        return;
      }


      const pointerType =
        pressPointerType.current ??
        ("pointerType" in event.nativeEvent &&
        typeof event.nativeEvent.pointerType === "string"
          ? event.nativeEvent.pointerType
          : null);
      pressPointerType.current = null;
      if (pointerType === TOUCH_POINTER_TYPE && current.onTouchToggle) {
        current.onTouchToggle();
        return;
      }
      current.onPointerSelect(event);
    },
  };
}
