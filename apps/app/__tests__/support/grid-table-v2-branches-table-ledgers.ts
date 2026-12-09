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
  "This branch table has no row selection or bulk-action model; ISS-11264 moved it to GridTableV2 without adding one.";
const NO_LINEAGE =
  "Branches render as flat rows with no parent/child lineage or row expansion.";
const NO_BANDS =
  "This table renders the flat branch collection its caller hands in and cuts no bands.";
const NO_ROW_DRAG =
  "Branch rows have no row-placement or band-move operation on this table, so there is no row drag.";
const NO_EXTRA_ROWS =
  "Nothing renders between or after the branch rows — no inline create, expansion panel or body footer — so the slot would be handed nothing to paint.";
const NO_ROW_PRESS_REPORT =
  "No row placement port listens for a row press on this table; the artifact list shell is the only host that hands one in (ISS-13479).";
const NATIVE_TAB_STOPS =
  "The branch link and cell controls keep their native tab stops; ISS-11264 did not add a header or cell keyboard mode to this table.";
const NO_UTILITY =
  "There is no favourite or other utility control ahead of the branch name on this table.";
const COMPOSITE_CELLS =
  "Branch cells paint chips, count cells and links through the shared branch cell renderer, not bare scalars, so there is no column value alignment to publish.";
const MEASURED_FRAME =
  "ProductGridTableV2 owns its measured-frame transition internally.";
const NO_ROW_DESTINATION =
  "The branch-name link owns navigation and detail opens from the row menu; the whole row is not a second destination.";
const NO_LEAD_TOOLTIP =
  "The lead column heading is the branch name, and this table holds no per-column help copy to gloss it with.";
const NO_LEAD_SORT_OPTIONS =
  "The lead sorts by branch name only; there is no alternate lead sort-key menu on this table.";
const NO_HEADER_ACTIONS =
  "Filtering and column visibility belong to the caller's surface, not a per-column header menu on this table.";
const NO_TRAILING_HEADER =
  "This table declares no trailing chrome column after its data columns, so there is no trailing track for a header to name.";
const NO_KEYBOARD_RESUME =
  "Nothing on this table records which row a reader left from, so there is no active-cell resume key to pass.";
const NO_RENDERED_ITEMS_CONSUMER =
  "No row selection or virtualization consumer on this table reads the rendered branch rows.";
const INTERACTIVE_GRID =
  "This table keeps the interactive grid's sort and column controls, so static table roles would change how its rows are navigated.";
const NO_FOLD_FIT =
  "Narrow widths use the always-active BranchCard compatibility projection, not a second fold-fitting policy over the columns.";

const SHARED_CAPABILITIES = {
  alignValuesToColumn: { notSupported: COMPOSITE_CELLS },
  allSelected: { inertWithout: "showSelectAll" },
  canDragRow: { inertWithout: "onGroupDrop" },
  canDropOnGroup: { inertWithout: "onGroupDrop" },
  canDropOnRow: { inertWithout: "onRowDrop" },
  collapseRowLabel: { inertWithout: "getChildren" },
  compactTreeLead: { inertWithout: "getChildren" },
  defaultExpandedRowIds: { inertWithout: "getChildren" },
  enableRowRangeDrag: { inertWithout: "onRowRangeDrag" },
  expandRowLabel: { inertWithout: "getChildren" },
  foldFitSettleMs: { inertWithout: "snapFoldToColumns" },
  getCardSelectionLabel: { inertWithout: "cardRender" },
  getChildren: { notSupported: NO_LINEAGE },
  groupCollapse: { inertWithout: "groups" },
  groupIcon: { inertWithout: "groups" },
  groups: { notSupported: NO_BANDS },
  headerActions: { notSupported: NO_HEADER_ACTIONS },
  isRowSelected: { notSupported: NO_SELECTION },
  leadingSortKey: SUPPLIED,
  leadingSortOptions: { notSupported: NO_LEAD_SORT_OPTIONS },
  leadingTooltip: { notSupported: NO_LEAD_TOOLTIP },
  leadingUtilityHeader: { inertWithout: "renderLeadingUtility" },
  leadingUtilityLabel: { inertWithout: "renderLeadingUtility" },
  mode: SUPPLIED,
  navigableHeaderCells: { notSupported: NATIVE_TAB_STOPS },
  onClearSort: { inertWithout: "leadingSortOptions" },
  onGroupDrop: { notSupported: NO_ROW_DRAG },
  onRenderedItemsChange: { notSupported: NO_RENDERED_ITEMS_CONSUMER },
  onRowClick: { notSupported: NO_ROW_DESTINATION },
  onRowDrop: { notSupported: NO_ROW_DRAG },
  onRowExpandedChange: { inertWithout: "getChildren" },
  onRowKeyboardNavigate: { notSupported: NATIVE_TAB_STOPS },
  onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
  onRowRangeDrag: { notSupported: NO_SELECTION },
  onRowSelectionToggle: { notSupported: NO_SELECTION },
  onSelectAll: { inertWithout: "showSelectAll" },
  onSelectAllRows: { notSupported: NO_SELECTION },
  onSort: SUPPLIED,
  preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
  preserveMeasuredContainer: { notSupported: MEASURED_FRAME },
  primaryRowGesture: { notSupported: NO_ROW_DRAG },
  renderAfterGroup: { inertWithout: "groups" },
  renderAfterItem: { notSupported: NO_EXTRA_ROWS },
  renderAfterRows: { notSupported: NO_EXTRA_ROWS },
  renderAfterSubgroup: { inertWithout: "groups" },
  renderLeadingUtility: { notSupported: NO_UTILITY },
  renderLeadingUtilityInWide: { inertWithout: "renderLeadingUtility" },
  rowDragHandleOnly: { notSupported: NO_ROW_DRAG },
  rowDragPreviewCount: { inertWithout: "rowDragPreviewLabel" },
  rowDragPreviewLabel: { notSupported: NO_ROW_DRAG },
  rowExpansion: { inertWithout: "getChildren" },
  showGroupCounts: { inertWithout: "groups" },
  showSelectAll: { notSupported: NO_SELECTION },
  someSelected: { inertWithout: "showSelectAll" },
  sortBy: SUPPLIED,
  sortDir: SUPPLIED,
  staticTableSemantics: { notSupported: INTERACTIVE_GRID },
  suppressCellTabStops: { notSupported: NATIVE_TAB_STOPS },
  trailingContent: { notSupported: NO_EXTRA_ROWS },
  trailingHeader: { notSupported: NO_TRAILING_HEADER },
  virtualizeRows: SUPPLIED,
} as const satisfies HostCapabilityLedger["capabilities"];

/**
 * The agent detail Branches tab table (ISS-11264 moved it from GridTable to
 * ProductGridTableV2). Its card projection reaches the grid through
 * `cardCompatibility`, and the caller decides column order and resizing.
 */
export const BRANCHES_TABLE_GRID_LEDGER = {
  capabilities: {
    ...SHARED_CAPABILITIES,
    cardRender: {
      notSupported:
        "ProductGridTableV2 receives the existing BranchCard through cardCompatibility, not a second cardRender.",
    },
    collapsePinnedLead: { inertWithout: "pinLeadColumn" },
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    leadingColumnWidth: {
      notSupported:
        "The lead track is the flexible `minmax(260px, 1fr)` this table builds into its own grid template, so it holds no pixel lead width to pass.",
    },
    movableColumnIds: {
      notSupported:
        "This table declares no per-column movability, so every ordered column is already the caller's to move.",
    },
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onLeadingColumnWidthChange: {
      notSupported:
        "The flexible lead track has no stored pixel width for a resize to write back.",
    },
    pinLeadColumn: {
      notSupported:
        "ISS-11264 preserves this table's existing unpinned branch column; it moved the render without changing scroll behavior.",
    },
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: {
      notSupported:
        "The resizable set is the natural width map this table seeds for its data columns, with no separate per-column resizability fact to narrow it.",
    },
    snapFoldToColumns: { notSupported: NO_FOLD_FIT },
  },
  componentModule: PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  componentPath: PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
  hostPath: "packages/app/branches/components/branches-table.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;

const FIXED_APPROVED_COLUMNS =
  "The approved table builds its columns from the approved branch column specs filtered by visibility; it takes no column order or widths from its caller.";

/**
 * The approved-branches variant `BranchesTable` delegates to (ISS-11264 moved
 * it from GridTable to ProductGridTableV2). It pins the lead column and fixes
 * the expanded mode, with no card projection or row menu.
 */
export const APPROVED_BRANCHES_TABLE_GRID_LEDGER = {
  capabilities: {
    ...SHARED_CAPABILITIES,
    cardRender: {
      notSupported:
        "This table fixes `mode` to `expanded` and passes no card projection, so there is no narrow card for a cardRender to paint.",
    },
    collapsePinnedLead: {
      notSupported:
        "This host keeps its existing pinned width during horizontal scroll.",
    },
    columnOrder: { notSupported: FIXED_APPROVED_COLUMNS },
    columnWidths: { notSupported: FIXED_APPROVED_COLUMNS },
    leadingColumnWidth: {
      notSupported:
        "The lead track is the flexible approved-branch lead width built into the grid template, so it holds no pixel lead width to pass.",
    },
    movableColumnIds: { inertWithout: "onColumnOrderChange" },
    onColumnOrderChange: { notSupported: FIXED_APPROVED_COLUMNS },
    onColumnWidthChange: { notSupported: FIXED_APPROVED_COLUMNS },
    onLeadingColumnWidthChange: {
      notSupported:
        "The flexible lead track has no stored pixel width for a resize to write back.",
    },
    pinLeadColumn: SUPPLIED,
    renderRowContextMenu: {
      notSupported:
        "The approved branch row offers no row menu; its lead link owns the branch's actions.",
    },
    resizableColumnIds: { inertWithout: "onColumnWidthChange" },
    snapFoldToColumns: {
      notSupported:
        "This table fixes `mode` to `expanded`, so there is no responsive fold for a column snap to tidy.",
    },
  },
  componentModule: PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  componentPath: PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
  hostPath: "packages/app/branches/components/approved-branches-table.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;
