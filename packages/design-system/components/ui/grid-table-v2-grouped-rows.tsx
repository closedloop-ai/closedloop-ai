"use client";


import {
  buildSubgroupKey,
  resolveGroupCount,
} from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import type { ComponentProps, ReactNode } from "react";
import { GridTableV2SectionHeaderRow } from "./grid-table-v2-section-header-row";
import { ReplayBlockedGroup } from "./replay-blocked-group";

export function renderGridTableV2GroupedRows<T>({
  collapsedGroups,
  flattenGridSiblings,
  groupDropHandlers,
  groupHeaderNavigation,
  groupIcon,
  groups,
  columnCount,
  isNarrowList,
  leadReservesDisclosureTrack,
  renderAfterGroupRow,
  pinLabel,
  renderGridItem,
  showGroupCounts,
  staticTableSemantics,
  toggleGroup,
}: {
  collapsedGroups: ReadonlySet<string>;
  columnCount: number;
  flattenGridSiblings: (items: readonly T[]) => GridRenderRow<T>[];
  groupDropHandlers: (
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => Record<string, unknown>;
  groupHeaderNavigation: (
    bandKey: string
  ) => ComponentProps<typeof GridTableV2SectionHeaderRow>["navigation"];
  groupIcon?: ReactNode;
  groups: readonly GridTableV2Group<T>[];
  isNarrowList: boolean;
  /** The grid pins its identity column, so band labels pin with it (IL-29). */
  pinLabel: boolean;
  /** The tree lead already paints the disclosure track, so the inset must not add a second. */
  leadReservesDisclosureTrack: boolean;
  renderAfterGroupRow: (groupKey: string) => ReactNode;
  renderGridItem: (row: GridRenderRow<T>) => ReactNode;
  showGroupCounts: boolean;
  staticTableSemantics: boolean;
  toggleGroup: (key: string) => void;
}): ReactNode {
  return groups.map((group) => {
    const isOpen = !collapsedGroups.has(group.key);
    const header = (
      <GridTableV2SectionHeaderRow
        className="bg-background py-3 font-semibold"
        columnCount={columnCount}
        count={resolveGroupCount(group, showGroupCounts)}
        icon={group.icon ?? groupIcon}
        isContinued={group.isContinued}
        isOpen={isOpen}
        label={group.label}
        navigation={groupHeaderNavigation(group.key)}
        pinLabel={pinLabel}
        staticTableSemantics={staticTableSemantics}
        onToggle={() => toggleGroup(group.key)}
      />
    );
    const hasStaticSubgroups =
      (staticTableSemantics || isNarrowList) && group.subgroups !== undefined;
    return (
      <div
        className={
          leadReservesDisclosureTrack
            ? GROUPED_TREE_ROW_LEAD_INSET_CLASS
            : GROUPED_ROW_LEAD_INSET_CLASS
        }
        data-grid-cell-id={
          group.subgroups === undefined
            ? JSON.stringify([group.key, null])
            : undefined
        }
        data-grid-grouped-rows=""
        key={group.key}
        role={hasStaticSubgroups ? "presentation" : "rowgroup"}
        {...groupDropHandlers(group)}
      >
        {hasStaticSubgroups ? <div role="rowgroup">{header}</div> : header}
        {isOpen && group.subgroups
          ? group.subgroups.map((subgroup) => {
              const subgroupKey = buildSubgroupKey(group.key, subgroup.key);
              const subgroupOpen = !collapsedGroups.has(subgroupKey);
              return (
                <div
                  data-grid-cell-id={JSON.stringify([group.key, subgroup.key])}
                  key={subgroupKey}
                  role="rowgroup"
                  {...groupDropHandlers(group, subgroup)}
                >
                  <GridTableV2SectionHeaderRow
                    className="bg-background py-3 pl-10 font-semibold [--group-label-inset:--spacing(10)]"
                    columnCount={columnCount}
                    count={resolveGroupCount(subgroup, showGroupCounts)}
                    icon={subgroup.icon ?? groupIcon}
                    isContinued={subgroup.isContinued}
                    isOpen={subgroupOpen}
                    label={subgroup.label}
                    navigation={groupHeaderNavigation(subgroupKey)}
                    pinLabel={pinLabel}
                    staticTableSemantics={staticTableSemantics}
                    onToggle={() => toggleGroup(subgroupKey)}
                  />
                  <ReplayBlockedGroup>
                    {subgroupOpen
                      ? flattenGridSiblings(subgroup.items).map(renderGridItem)
                      : null}
                    {subgroupOpen ? renderAfterGroupRow(subgroupKey) : null}
                  </ReplayBlockedGroup>
                </div>
              );
            })
          : null}
        <ReplayBlockedGroup>
          {isOpen && !group.subgroups
            ? flattenGridSiblings(group.items).map(renderGridItem)
            : null}
          {renderAfterGroupRow(group.key)}
        </ReplayBlockedGroup>
      </div>
    );
  });
}

/**
 * Grouped rows inset their identity under the band label. Only the lead cell
 * takes it: padding the whole row would push every body cell off its column
 * header, and the band header is not a lead cell (tamsinb review on #9116).
 *
 * The inset is 12px, the lead padding after a leading track, plus one tree
 * disclosure track (the control and its gap), and nothing more (ISS-14817,
 * Marisol Ashgrove: "keep the disclosure track and remove the 12px").
 */
export const GROUPED_ROW_LEAD_INSET_CLASS =
  "[&_[data-grid-row]_[data-grid-lead-cell]]:grid-grouped-lead-padding";

/** {@link GROUPED_ROW_LEAD_INSET_CLASS} for a grouped placeholder row's own lead cell. */
export const GROUPED_ROW_LEAD_PADDING_CLASS =
  "grid-grouped-lead-padding";

/**
 * {@link GROUPED_ROW_LEAD_INSET_CLASS} when the tree lead reserves the
 * disclosure track itself: only the 12px base, so a row keeps one track.
 */
export const GROUPED_TREE_ROW_LEAD_INSET_CLASS =
  "[&_[data-grid-row]_[data-grid-lead-cell]]:pl-3";
