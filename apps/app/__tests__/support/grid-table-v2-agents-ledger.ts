import { GRID_TABLE_V2_CAPABILITY_KINDS } from "@repo/app/shared/lib/grid-table-v2-capability-kinds";
import {
  PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
} from "./grid-table-v2-component-targets";
import {
  type HostCapabilityLedger,
  SUPPLIED,
} from "./surface-capability-parity";

const NO_SELECTION =
  "Agents retains its existing read-only inventory rows and per-row actions, without row selection or bulk actions.";
const NO_LINEAGE =
  "Component families render as flat rows; Versions opens through the existing row action rather than tree expansion.";
const NO_ROW_DRAG =
  "Agent definitions are read-only; grouping does not provide a writable destination for row placement.";
const NO_EXTRA_ROWS =
  "Metrics and pagination sit outside the row scroller; there is no inline create, expanded panel or after-band content.";
const FIXED_WIDTHS =
  "Column widths come from the Agents registry; the existing surface persists visibility and order, not resized widths.";
const NO_UTILITY = "Agents has no utility track ahead of the component name.";
const NATIVE_TAB_STOPS =
  "The existing row links and actions retain native tab stops; this migration does not add a header or cell keyboard mode.";

export const AGENTS_GRID_LEDGER = {
  capabilities: {
    collapsePinnedLead: {
      notSupported:
        "This host keeps its existing lead layout during horizontal scroll.",
    },
    alignValuesToColumn: {
      notSupported:
        "Agents numeric cells align through their own shared cell renderers.",
    },
    allSelected: { inertWithout: "showSelectAll" },
    canDragRow: { inertWithout: "onGroupDrop" },
    canDropOnGroup: { inertWithout: "onGroupDrop" },
    canDropOnRow: { inertWithout: "onRowDrop" },
    cardRender: {
      notSupported:
        "ProductGridTableV2 receives the existing AgentCard through cardCompatibility, not a second cardRender.",
    },
    getCardSelectionLabel: { inertWithout: "cardRender" },
    rowDragPreviewLabel: { notSupported: NO_ROW_DRAG },
    rowDragPreviewCount: { inertWithout: "rowDragPreviewLabel" },
    collapseRowLabel: { inertWithout: "getChildren" },
    compactTreeLead: { inertWithout: "getChildren" },
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: { inertWithout: "getChildren" },
    enableRowRangeDrag: { inertWithout: "onRowRangeDrag" },
    expandRowLabel: { inertWithout: "getChildren" },
    foldFitSettleMs: { inertWithout: "snapFoldToColumns" },
    getChildren: { notSupported: NO_LINEAGE },
    groupCollapse: {
      notSupported:
        "The grid owns the existing mount-local group collapse; Agents persists no separate collapse state.",
    },
    groupIcon: {
      notSupported:
        "Agent groups are named by their labels and supply no per-band glyph.",
    },
    groups: SUPPLIED,
    headerActions: {
      notSupported:
        "Filtering and column visibility remain in the existing Agents toolbar.",
    },
    isRowSelected: { notSupported: NO_SELECTION },
    leadingColumnWidth: { notSupported: FIXED_WIDTHS },
    leadingSortKey: SUPPLIED,
    leadingSortOptions: {
      notSupported:
        "The lead sorts by component name; Agents has no alternate lead sort-key menu.",
    },
    leadingTooltip: {
      notSupported:
        "The Component heading retains its existing label without additional help copy.",
    },
    leadingUtilityHeader: { inertWithout: "renderLeadingUtility" },
    leadingUtilityLabel: { inertWithout: "renderLeadingUtility" },
    mode: SUPPLIED,
    movableColumnIds: SUPPLIED,
    navigableHeaderCells: { notSupported: NATIVE_TAB_STOPS },
    onClearSort: { inertWithout: "leadingSortOptions" },
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: { notSupported: FIXED_WIDTHS },
    onGroupDrop: { notSupported: NO_ROW_DRAG },
    onLeadingColumnWidthChange: { notSupported: FIXED_WIDTHS },
    onRenderedItemsChange: {
      notSupported:
        "Agents paginates before rendering and has no rendered-row selection or virtualization consumer.",
    },
    onRowClick: {
      notSupported:
        "The existing component-name link owns navigation; the whole row is not a second destination.",
    },
    onRowDrop: { notSupported: NO_ROW_DRAG },
    onRowPointerDown: { notSupported: NO_ROW_DRAG },
    onRowExpandedChange: { inertWithout: "getChildren" },
    onRowKeyboardNavigate: { notSupported: NATIVE_TAB_STOPS },
    onRowRangeDrag: { notSupported: NO_SELECTION },
    onRowSelectionToggle: { notSupported: NO_SELECTION },
    onSelectAll: { inertWithout: "showSelectAll" },
    onSelectAllRows: { notSupported: NO_SELECTION },
    onSort: SUPPLIED,
    pinLeadColumn: {
      notSupported:
        "ISS-11264 preserves the existing unpinned component column; pinning is separate ISS-10056 work.",
    },
    preferredActiveCellKey: {
      notSupported:
        "Agents stores no active-cell resume key; existing links keep native focus behavior.",
    },
    primaryRowGesture: { notSupported: NO_ROW_DRAG },
    preserveMeasuredContainer: {
      notSupported:
        "ProductGridTableV2 owns its measured-frame transition internally.",
    },
    renderAfterGroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: SUPPLIED,
    renderLeadingUtility: { notSupported: NO_UTILITY },
    renderLeadingUtilityInWide: { inertWithout: "renderLeadingUtility" },
    renderRowContextMenu: {
      notSupported:
        "AgentCard owns its actions. This grid does not own artifact row actions.",
    },
    resizableColumnIds: { inertWithout: "onColumnWidthChange" },
    rowDragHandleOnly: { notSupported: NO_ROW_DRAG },
    rowExpansion: { inertWithout: "getChildren" },
    showGroupCounts: SUPPLIED,
    showSelectAll: { notSupported: NO_SELECTION },
    snapFoldToColumns: {
      notSupported:
        "The shared responsive adapter and existing cards own narrow presentation, not a second fold-fitting policy.",
    },
    someSelected: { inertWithout: "showSelectAll" },
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    staticTableSemantics: {
      notSupported:
        "Agents retains the interactive grid's sorting and column-order controls.",
    },
    suppressCellTabStops: { notSupported: NATIVE_TAB_STOPS },
    trailingContent: { notSupported: NO_EXTRA_ROWS },
    trailingHeader: {
      notSupported:
        "Actions is an existing registry column; there is no separate trailing header control.",
    },
    virtualizeRows: SUPPLIED,
  },
  componentModule: PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  componentPath: PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
  hostPath: "packages/app/agents/components/workspace/agents-table.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;
