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

const READ_ONLY_EVIDENCE =
  "Invocation evidence is a read-only list of one delivered page with no row selection, bulk action or row placement.";
const NO_LINEAGE =
  "Invocations render as flat rows with no parent/child lineage or row expansion.";
const DELIVERED_ORDER =
  "The list renders the evidence page in the order the API delivered it; this host holds no sort state to pass.";
const FIXED_TEMPLATE =
  "Column tracks are the fixed invocation grid template; this host stores no per-column order or width state.";
const NO_EXTRA_ROWS =
  "The population summary and truncation notice sit outside the grid, so there is no inline content after rows or items.";
const NATIVE_TAB_STOPS =
  "Session links and copy buttons in the cells keep their native tab stops; ISS-11264 did not add a header or cell keyboard mode.";
const NO_ROW_PRESS_REPORT =
  "No row placement port listens for a row press on this table; the artifact list shell is the only host that hands one in (ISS-13479).";

/**
 * The agent component Invocation evidence list (ISS-11264 moved it from
 * GridTable to ProductGridTableV2). It passes only the required grid props
 * and an explicit `virtualizeRows={false}`.
 */
export const INVOCATION_EVIDENCE_GRID_LEDGER = {
  capabilities: {
    alignValuesToColumn: {
      notSupported:
        "Invocation cells paint chips, links and copy buttons through their own renderers, not bare scalars to align.",
    },
    allSelected: { inertWithout: "showSelectAll" },
    canDragRow: { inertWithout: "onGroupDrop" },
    canDropOnGroup: { inertWithout: "onGroupDrop" },
    canDropOnRow: { inertWithout: "onRowDrop" },
    cardRender: {
      notSupported:
        "This list has no card projection: at narrow widths it renders the grid's own one-column list.",
    },
    collapsePinnedLead: { inertWithout: "pinLeadColumn" },
    collapseRowLabel: { inertWithout: "getChildren" },
    columnOrder: { notSupported: FIXED_TEMPLATE },
    columnWidths: { notSupported: FIXED_TEMPLATE },
    compactTreeLead: { inertWithout: "getChildren" },
    defaultExpandedRowIds: { inertWithout: "getChildren" },
    enableRowRangeDrag: { inertWithout: "onRowRangeDrag" },
    expandRowLabel: { inertWithout: "getChildren" },
    foldFitSettleMs: { inertWithout: "snapFoldToColumns" },
    getCardSelectionLabel: { inertWithout: "cardRender" },
    getChildren: { notSupported: NO_LINEAGE },
    groupCollapse: { inertWithout: "groups" },
    groupIcon: { inertWithout: "groups" },
    groups: {
      notSupported:
        "The evidence page renders as one flat list of invocations and cuts no bands.",
    },
    headerActions: {
      notSupported:
        "The evidence list has no filter or column-visibility model for a per-column header menu to open.",
    },
    isRowSelected: { notSupported: READ_ONLY_EVIDENCE },
    leadingColumnWidth: { notSupported: FIXED_TEMPLATE },
    leadingSortKey: { inertWithout: "onSort" },
    leadingSortOptions: { notSupported: DELIVERED_ORDER },
    leadingTooltip: {
      notSupported:
        "The Invocation heading keeps its existing label; this host holds no lead-column help copy.",
    },
    leadingUtilityHeader: { inertWithout: "renderLeadingUtility" },
    leadingUtilityLabel: { inertWithout: "renderLeadingUtility" },
    mode: {
      notSupported:
        "The `auto` default is the responsive behavior this list keeps; it pins no layout of its own.",
    },
    movableColumnIds: { inertWithout: "onColumnOrderChange" },
    navigableHeaderCells: { notSupported: NATIVE_TAB_STOPS },
    onClearSort: { inertWithout: "leadingSortOptions" },
    onColumnOrderChange: { notSupported: FIXED_TEMPLATE },
    onColumnWidthChange: { notSupported: FIXED_TEMPLATE },
    onGroupDrop: { notSupported: READ_ONLY_EVIDENCE },
    onLeadingColumnWidthChange: { notSupported: FIXED_TEMPLATE },
    onRenderedItemsChange: {
      notSupported:
        "No selection or virtualization consumer on this list reads the rendered invocation rows.",
    },
    onRowClick: {
      notSupported:
        "The session links inside the cells own navigation; the whole row is not a second destination.",
    },
    onRowDrop: { notSupported: READ_ONLY_EVIDENCE },
    onRowExpandedChange: { inertWithout: "getChildren" },
    onRowKeyboardNavigate: { notSupported: NATIVE_TAB_STOPS },
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: { notSupported: READ_ONLY_EVIDENCE },
    onRowSelectionToggle: { notSupported: READ_ONLY_EVIDENCE },
    onSelectAll: { inertWithout: "showSelectAll" },
    onSelectAllRows: { notSupported: READ_ONLY_EVIDENCE },
    onSort: { notSupported: DELIVERED_ORDER },
    pinLeadColumn: {
      notSupported:
        "ISS-11264 preserves this list's existing unpinned Invocation column; it moved the render without changing scroll behavior.",
    },
    preferredActiveCellKey: {
      notSupported:
        "Nothing on this list records which row a reader left from, so there is no active-cell resume key to pass.",
    },
    preserveMeasuredContainer: {
      notSupported:
        "ProductGridTableV2 owns its measured-frame transition internally.",
    },
    primaryRowGesture: { notSupported: READ_ONLY_EVIDENCE },
    renderAfterGroup: { inertWithout: "groups" },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { inertWithout: "groups" },
    renderLeadingUtility: {
      notSupported:
        "There is no favourite or other utility control ahead of an invocation's name.",
    },
    renderLeadingUtilityInWide: { inertWithout: "renderLeadingUtility" },
    renderRowContextMenu: {
      notSupported:
        "Invocation evidence rows offer no row actions, so there is no row menu to render.",
    },
    resizableColumnIds: { inertWithout: "onColumnWidthChange" },
    rowDragHandleOnly: { notSupported: READ_ONLY_EVIDENCE },
    rowDragPreviewCount: { inertWithout: "rowDragPreviewLabel" },
    rowDragPreviewLabel: { notSupported: READ_ONLY_EVIDENCE },
    rowExpansion: { inertWithout: "getChildren" },
    showGroupCounts: { inertWithout: "groups" },
    showSelectAll: { notSupported: READ_ONLY_EVIDENCE },
    snapFoldToColumns: {
      notSupported:
        "The shared viewport breakpoint selects the one-column projection; this list has no second fold-fitting policy.",
    },
    someSelected: { inertWithout: "showSelectAll" },
    sortBy: { notSupported: DELIVERED_ORDER },
    sortDir: { inertWithout: "sortBy" },
    staticTableSemantics: {
      notSupported:
        "ISS-11264 moved this list onto the interactive grid it already rendered; switching it to static table roles would change its navigation.",
    },
    suppressCellTabStops: { notSupported: NATIVE_TAB_STOPS },
    trailingContent: { notSupported: NO_EXTRA_ROWS },
    trailingHeader: {
      notSupported:
        "The evidence list declares no trailing chrome column after Evidence source, so there is no trailing header to name.",
    },
    virtualizeRows: SUPPLIED,
  },
  componentModule: PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  componentPath: PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
  hostPath:
    "packages/app/agents/components/workspace/invocation-evidence-list.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;
