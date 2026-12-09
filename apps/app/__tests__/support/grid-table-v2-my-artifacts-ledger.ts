import { GRID_TABLE_V2_CAPABILITY_KINDS } from "@repo/app/shared/lib/grid-table-v2-capability-kinds";
import {
  type HostCapabilityLedger,
  SUPPLIED,
} from "./surface-capability-parity";

const NO_SELECTION =
  "My Artifacts holds no row selection or bulk action; the design lists the user's artifacts to scan and open.";
const NO_LINEAGE =
  "My Artifacts rows are flat artifacts: no parent/child lineage or expansion.";
const NO_EXTRA_ROWS =
  "My Artifacts has no per-row panel, after-band content or body footer.";
const FIXED_COLUMNS =
  "The columns are PRD-830's fixed proposal (question 7), resolved once through resolveColumnLayout: not movable, resizable or persisted.";
const NO_ORDERING =
  "Rows keep the model's order, most recently updated first (PRD-830 section 5); the design offers no header sort.";
const NO_ROW_DRAG = "My Artifacts rows have no drag or placement operation.";

export const MY_ARTIFACTS_GRID_LEDGER = {
  capabilities: {
    collapsePinnedLead: {
      notSupported:
        "This host keeps its existing lead layout during horizontal scroll.",
    },
    alignValuesToColumn: {
      notSupported:
        "Every column renders text, people, choices or a date at the start edge; the table has no end-aligned value for the seam to carry.",
    },
    allSelected: { inertWithout: "showSelectAll" },
    canDragRow: { inertWithout: "onGroupDrop" },
    canDropOnGroup: { inertWithout: "onGroupDrop" },
    canDropOnRow: { inertWithout: "onRowDrop" },
    cardRender: {
      notSupported:
        "The table has no card projection: at narrow widths it renders the grid's own one-column list.",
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
    groupCollapse: { inertWithout: "groups" },
    groupIcon: { inertWithout: "groups" },
    groups: {
      notSupported:
        "PRD-830 gives My Artifacts no grouping; the table receives one flat list.",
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
        "The lead column is the artifact title and id, which needs no gloss; the design holds no per-column help copy.",
    },
    leadingUtilityHeader: { inertWithout: "renderLeadingUtility" },
    leadingUtilityLabel: { inertWithout: "renderLeadingUtility" },
    mode: {
      notSupported:
        "The table relies on the grid's default responsive mode; the design has no mode preference to pass.",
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
        "No selection or virtualization state consumes the rendered rows.",
    },
    onRowClick: {
      notSupported:
        "The design does not yet open an artifact from this table; its rows have no destination wired.",
    },
    onRowDrop: { notSupported: NO_ROW_DRAG },
    onRowPointerDown: { notSupported: NO_ROW_DRAG },
    onRowExpandedChange: { inertWithout: "getChildren" },
    onRowKeyboardNavigate: {
      notSupported:
        "Static table roles keep native navigation instead of a row-level keyboard route.",
    },
    onRowRangeDrag: { notSupported: NO_SELECTION },
    onRowSelectionToggle: { notSupported: NO_SELECTION },
    onSelectAll: { inertWithout: "showSelectAll" },
    onSelectAllRows: { inertWithout: "showSelectAll" },
    onSort: { notSupported: NO_ORDERING },
    pinLeadColumn: {
      notSupported: "The static table has no sticky identity-track contract.",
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
      notSupported: "No utility control precedes an artifact's title.",
    },
    renderLeadingUtilityInWide: { inertWithout: "renderLeadingUtility" },
    renderRowContextMenu: {
      notSupported: "The row link owns navigation on this inbox table.",
    },
    resizableColumnIds: { inertWithout: "onColumnWidthChange" },
    rowDragHandleOnly: { notSupported: NO_ROW_DRAG },
    rowExpansion: { inertWithout: "getChildren" },
    showGroupCounts: { inertWithout: "groups" },
    showSelectAll: { notSupported: NO_SELECTION },
    snapFoldToColumns: {
      notSupported:
        "The narrow projection is the grid's shared one-column list, not whole-column fold fitting.",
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
      notSupported: "The table has no trailing header control.",
    },
    virtualizeRows: SUPPLIED,
  },
  componentModule: "@repo/design-system/components/ui/grid-table-v2",
  componentName: "GridTableV2",
  componentPath: "packages/design-system/components/ui/grid-table-v2.tsx",
  hostPath:
    "packages/app/inbox/components/inbox-v2-notifications/my-artifacts-table.tsx",
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
} as const satisfies HostCapabilityLedger;

const FIRST_PARTY_NO_MULTI_SELECTION =
  "The first-party My Artifacts table marks the one row open beside it; it has no multi-row selection or bulk action.";

export const FIRST_PARTY_MY_ARTIFACTS_GRID_LEDGER = {
  ...MY_ARTIFACTS_GRID_LEDGER,
  capabilities: {
    ...MY_ARTIFACTS_GRID_LEDGER.capabilities,
    isRowSelected: SUPPLIED,
    leadingColumnWidth: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onLeadingColumnWidthChange: SUPPLIED,
    onRowClick: SUPPLIED,
    resizableColumnIds: SUPPLIED,
    onRowRangeDrag: { notSupported: FIRST_PARTY_NO_MULTI_SELECTION },
    onRenderedItemsChange: {
      notSupported:
        "The one open row is tracked by id, and the list is not virtualized, so nothing consumes the rendered rows.",
    },
    onRowKeyboardNavigate: {
      notSupported:
        "Static table roles keep native tab stops: each row's lead cell renders a button that opens it (ISS-14407), so the mount needs no row keyboard route.",
    },
    onRowSelectionToggle: { notSupported: FIRST_PARTY_NO_MULTI_SELECTION },
    renderRowContextMenu: {
      notSupported: "The row click owns navigation on this inbox table.",
    },
    showSelectAll: { notSupported: FIRST_PARTY_NO_MULTI_SELECTION },
  },
  hostPath: "packages/app/inbox/components/first-party/my-artifacts-table.tsx",
} as const satisfies HostCapabilityLedger;
