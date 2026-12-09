import { GRID_TABLE_V2_CAPABILITY_KINDS } from "@repo/app/shared/lib/grid-table-v2-capability-kinds";
import {
  type HostCapabilityLedger,
  SUPPLIED,
} from "./surface-capability-parity";

const NO_SELECTION =
  "The report's static amount tables have no row selection or bulk-action model.";
const NO_LINEAGE =
  "Report rows are flat amounts: no parent/child lineage or expansion.";
const NO_EXTRA_ROWS =
  "Report tables have no per-row panel, after-band content or body footer; totals render outside the grid.";
const FIXED_COLUMNS =
  "Report columns are a fixed, caller-declared set: not movable, resizable or persisted.";
const NO_ORDERING =
  "Report tables keep the order the report computed; they offer no sort.";
const NO_ROW_DRAG =
  "Report rows are read-only amounts with no drag or placement operation.";

const NO_ROW_PRESS_REPORT =
  "No row placement port listens for a row press on this table; the artifact list shell is the only host that hands one in (ISS-13479).";

export const REPORT_GRID_LEDGER = {
  capabilities: {
    collapsePinnedLead: {
      notSupported:
        "This host keeps its existing lead layout during horizontal scroll.",
    },
    alignValuesToColumn: {
      notSupported:
        "Numeric values already render through TableNumberCell; the grid has no separate per-column alignment to carry.",
    },
    allSelected: { inertWithout: "showSelectAll" },
    canDragRow: { inertWithout: "onGroupDrop" },
    canDropOnGroup: { inertWithout: "onGroupDrop" },
    canDropOnRow: { inertWithout: "onRowDrop" },
    cardRender: SUPPLIED,
    getCardSelectionLabel: {
      notSupported: NO_SELECTION,
    },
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
    groupCollapse: { inertWithout: "groups" },
    groupIcon: { inertWithout: "groups" },
    groups: {
      notSupported:
        "Report grouping happens in the breakdown above the table; each table receives one flat population.",
    },
    headerActions: { notSupported: NO_ORDERING },
    isRowSelected: { inertWithout: "showSelectAll" },
    leadingColumnWidth: {
      notSupported:
        "The lead track is declared once through resolveColumnLayout's leadingTracks.",
    },
    leadingSortKey: { notSupported: NO_ORDERING },
    leadingSortOptions: { notSupported: NO_ORDERING },
    leadingTooltip: {
      notSupported:
        "The lead column's label is supplied by the caller; the report has no per-column help copy.",
    },
    leadingUtilityHeader: { inertWithout: "renderLeadingUtility" },
    leadingUtilityLabel: { inertWithout: "renderLeadingUtility" },
    mode: {
      notSupported:
        "The table relies on the grid's default responsive mode; the report has no mode preference to pass.",
    },
    movableColumnIds: { inertWithout: "onColumnOrderChange" },
    navigableHeaderCells: {
      notSupported:
        "Static table roles keep native tab stops, not a roving-header walk.",
    },
    onClearSort: { inertWithout: "leadingSortOptions" },
    onColumnOrderChange: { notSupported: FIXED_COLUMNS },
    onColumnWidthChange: { notSupported: FIXED_COLUMNS },
    onGroupDrop: { notSupported: NO_ROW_DRAG },
    onLeadingColumnWidthChange: { notSupported: FIXED_COLUMNS },
    onRenderedItemsChange: {
      notSupported:
        "No selection or virtualization state consumes the rendered report rows.",
    },
    onRowClick: {
      notSupported:
        "Report table rows are values, not destinations; drill-downs live in the breakdown rows.",
    },
    onRowDrop: { notSupported: NO_ROW_DRAG },
    onRowExpandedChange: { inertWithout: "getChildren" },
    onRowKeyboardNavigate: {
      notSupported:
        "Static table roles keep native navigation instead of a row-level keyboard route.",
    },
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: { notSupported: NO_SELECTION },
    onRowSelectionToggle: { notSupported: NO_SELECTION },
    onSelectAll: { inertWithout: "showSelectAll" },
    onSelectAllRows: { inertWithout: "showSelectAll" },
    onSort: { notSupported: NO_ORDERING },
    pinLeadColumn: {
      notSupported:
        "The static report table has no sticky identity-track contract.",
    },
    preferredActiveCellKey: {
      notSupported:
        "Static table roles do not use the grid's resumed active-cell key.",
    },
    primaryRowGesture: { notSupported: NO_ROW_DRAG },
    preserveMeasuredContainer: {
      notSupported:
        "A direct auto grid already retains its measured frame across modes.",
    },
    renderAfterGroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: { notSupported: NO_EXTRA_ROWS },
    renderLeadingUtility: {
      notSupported: "No utility control precedes a report row label.",
    },
    renderLeadingUtilityInWide: { inertWithout: "renderLeadingUtility" },
    renderRowContextMenu: {
      notSupported: "Report rows are read-only values without per-row actions.",
    },
    resizableColumnIds: { inertWithout: "onColumnWidthChange" },
    rowDragHandleOnly: { notSupported: NO_ROW_DRAG },
    rowExpansion: { inertWithout: "getChildren" },
    showGroupCounts: { inertWithout: "groups" },
    showSelectAll: { notSupported: NO_SELECTION },
    snapFoldToColumns: {
      notSupported:
        "The narrow projection is the report's own card render, not whole-column fold fitting.",
    },
    someSelected: { inertWithout: "showSelectAll" },
    sortBy: { notSupported: NO_ORDERING },
    sortDir: { notSupported: NO_ORDERING },
    staticTableSemantics: SUPPLIED,
    suppressCellTabStops: {
      notSupported: "Static table roles retain native tab stops.",
    },
    trailingContent: { notSupported: NO_EXTRA_ROWS },
    trailingHeader: {
      notSupported: "The report table has no trailing header control.",
    },
    virtualizeRows: SUPPLIED,
  },
  componentModule: "@repo/design-system/components/ui/grid-table-v2",
  componentName: "GridTableV2",
  componentPath: "packages/design-system/components/ui/grid-table-v2.tsx",
  hostPath:
    "packages/app/insights/components/token-capitalization/report-grid.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;
