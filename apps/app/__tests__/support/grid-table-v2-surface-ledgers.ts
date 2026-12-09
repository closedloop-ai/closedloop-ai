import { GRID_TABLE_V2_CAPABILITY_KINDS } from "@repo/app/shared/lib/grid-table-v2-capability-kinds";
import { AGENTS_GRID_LEDGER } from "./grid-table-v2-agents-ledger";
import {
  APPROVED_BRANCHES_TABLE_GRID_LEDGER,
  BRANCHES_TABLE_GRID_LEDGER,
} from "./grid-table-v2-branches-table-ledgers";
import {
  GRID_TABLE_V2_COMPONENT_MODULE,
  GRID_TABLE_V2_COMPONENT_NAME,
  GRID_TABLE_V2_COMPONENT_PATH,
  PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
  PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
  PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
} from "./grid-table-v2-component-targets";
import { INVOCATION_EVIDENCE_GRID_LEDGER } from "./grid-table-v2-invocation-evidence-ledger";
import {
  FIRST_PARTY_MY_ARTIFACTS_GRID_LEDGER,
  MY_ARTIFACTS_GRID_LEDGER,
} from "./grid-table-v2-my-artifacts-ledger";
import { REPORT_GRID_LEDGER } from "./grid-table-v2-report-grid-ledger";
import { NO_ROW_CONTEXT_MENU } from "./grid-table-v2-row-context-menu-claim";
import { SESSION_DETAIL_GRID_LEDGER } from "./grid-table-v2-session-detail-ledger";
import {
  type HostCapabilityLedger,
  SUPPLIED,
} from "./surface-capability-parity";

const NO_ROW_LINEAGE =
  "This table renders a flat collection and passes no `getChildren`, so it is a `grid` and not a `treegrid`: there is no lineage to expand and no expansion to be told about.";
const INERT_WITHOUT_LINEAGE = { inertWithout: "getChildren" } as const;

const INERT_WITHOUT_RANGE_DRAG = { inertWithout: "onRowRangeDrag" } as const;

const INERT_WITHOUT_FOLD_FIT = { inertWithout: "snapFoldToColumns" } as const;

const UTILITY_HEADER_HIDES_LABEL =
  "A supplied node wins over the labelled fallback, so passing one here made `leadingUtilityLabel` inert and left the favourite `columnheader` with no accessible name at all. The header is visually blank either way; omitting it is what keeps the column named.";

const NO_UTILITY_TRACK =
  "There is no leading utility control on this table — no favourite star and no per-row affordance ahead of the name — so the track it would name or fill is not declared in this surface's grid template.";

const FLEXIBLE_LEAD_TRACK_CLAIM = {
  notSupported:
    "The board's lead track is `minmax(350px, 1fr)` and flexes with the viewport. The resize seam adjusts and folds back a PIXEL width, which this body holds nowhere and could not put back into a flexible track.",
} as const;

const FLEXIBLE_LEAD_TRACK =
  "The lead track is `minmax(300px, 1fr)` and flexes with the viewport. The resize seam adjusts and folds back a PIXEL width, which this surface holds nowhere and could not put back into a flexible track.";

const CLOSED_KEYBOARD_MODEL =
  "This table ships the pre-ISS-8930 keyboard model: its header row is outside the arrow walk and every control in a cell keeps its own native tab stop. Opening either here would change what a keyboard user reaches, with no gate on this surface to open it behind.";

const NATIVE_CELL_TAB_STOPS =
  "Every control in a branch row keeps its own native tab stop. Folding them behind one roving cell stop would change what a keyboard user reaches on this table, and this surface reads no gate it could open that behind.";

const NO_BAND_GLYPH =
  "The bands this table cuts are named by a person, a repository or a review state, and this surface holds no per-band glyph for any of them. The band's word is what distinguishes it, which is the reading a hue or an icon alone could not carry anyway.";

const EPHEMERAL_BAND_COLLAPSE =
  "Band collapse on this table lives only as long as the table is mounted — nothing here persists it, restores it from a link, or shares it with a second view of the same bands — so the grid's own state IS this surface's answer, and a port would be a second copy of one fact.";

const INERT_WITHOUT_SELECT_ALL = { inertWithout: "showSelectAll" } as const;
const HEADER_SELECT_ALL_REMOVED = {
  notSupported:
    "ISS-13007 removes the header checkbox from this list; row selection and Cmd/Ctrl+A remain through the row-selection props and `onSelectAllRows`.",
} as const;
const INERT_WITHOUT_SORT_OPTIONS = {
  inertWithout: "leadingSortOptions",
} as const;

const LEAD_HEADER_OWNED_BY_ACTIONS_MENU =
  "This table's lead header already opens the shared column-actions menu, which owns its sort. A second dropdown hung on the same label would be two menus on one control, and the header resolves the actions menu first, so the list would never open.";

const NO_EXTRA_ROWS =
  "Nothing on this surface renders between or after the rows — no inline create, no per-row expansion panel, no footer row inside the table body — so the slot would be handed nothing to paint.";

const NO_TRAILING_CONTENT = {
  notSupported:
    "ISS-13111 added this slot for the portable artifact list's append-loading indicator. This host passes no non-row content to paint below the grid at its full scroll width; anything it shows after its rows goes through `renderAfterRows` or sits outside the grid.",
} as const;

const NO_PER_COLUMN_MOVABILITY =
  "This table builds its column array by hand and declares no per-column movability, so every ordered column is already the user's to move. Naming a subset here would take the drag off columns nothing on this surface has declared fixed.";

const NO_PER_COLUMN_RESIZABILITY =
  "The resizable set on this table IS the width map this surface seeds, and there is no separate per-column resizability fact behind it to narrow that with. A list here could only restate the map or withhold a drag no declaration asks for.";

const REGISTRY_DECLARES_NO_UNRESIZABLE_COLUMN =
  "Every column in the Branches registry resolves resizable and carries a declared width, so the emitted list is exactly the width map the grid already intersects a resize handle against. Passing it would restate that map, and a subset would withhold a drag no declaration asks for.";

const NO_KEYBOARD_RESUME =
  "Nothing on this surface records which row a reader left the table from, so there is no remembered row for a resume key to name — and no gate here to open a resume behind. Composing a key anyway would move the tab stop to a row this table chose rather than one the reader did.";

const NO_VALUE_COLUMN_ALIGNMENT =
  "Every data column on this table paints a composite — an icon beside a word, an avatar beside a name, a formatted date — rather than a bare scalar, so there are no digits to align a column on and the option would only shift composites off their own baseline.";

const NO_ROW_PRESS_REPORT =
  "No row placement port listens for a row press on this table; the artifact list shell is the only host that hands one in (ISS-13479).";
const NO_COMPETING_PRIMARY_GESTURE =
  "This mount has no competing row-range and row-move operations to arbitrate; its callback-derived grid behavior is the only approved primary row gesture it can offer.";

const HANDLE_ONLY_ROW_DRAG =
  "A row here drags only from its handle and a plain drag on the row body selects a range (ISS-13164, Daveth Oakhurst 2026-11-12), so the two operations no longer compete for one gesture: ProductGridTableV2 clears the primary gesture whenever the host passes `rowDrag`.";

const PROJECTS_LEAD_WIDTH_OWNED_BY_TEMPLATE =
  "This table composes its own `gridTemplateColumns` from the lead width its caller passes, so the lead track is already sized before the grid sees it. Passing the number again would be a second declaration of one width, and the grid's copy would not be the one the template used.";

const INERT_WITHOUT_UTILITY_TRACK = {
  inertWithout: "renderLeadingUtility",
} as const;

const INERT_UNDER_GROUPING = { inertUnder: "groups" } as const;

const base = (
  hostPath: string,
  capabilities: HostCapabilityLedger["capabilities"],
  component: Pick<
    HostCapabilityLedger,
    "componentModule" | "componentName" | "componentPath"
  > = {
    componentModule: GRID_TABLE_V2_COMPONENT_MODULE,
    componentName: GRID_TABLE_V2_COMPONENT_NAME,
    componentPath: GRID_TABLE_V2_COMPONENT_PATH,
  }
): HostCapabilityLedger => ({
  capabilities: {
    cardRender: {
      notSupported:
        component.componentName === PRODUCT_GRID_TABLE_V2_COMPONENT_NAME
          ? "Any card fallback on this mount is ProductGridTableV2's `cardCompatibility` adapter, which owns the captured-main cards; a direct `cardRender` beside it would be a second card renderer for one list."
          : "This table has no card projection: at narrow widths it renders the grid's own one-column list.",
    },
    getCardSelectionLabel: { inertWithout: "cardRender" },
    rowDragPreviewLabel: {
      notSupported:
        "This table offers no before, inside or after row placement, and the grip-and-title preview belongs to row placement; any band move here keeps the browser's own drag image.",
    },
    rowDragPreviewCount: { inertWithout: "rowDragPreviewLabel" },
    canDropOnRow: { inertWithout: "onRowDrop" },
    onRowDrop: {
      notSupported:
        "This table provides no before, inside or after row-placement operation; any group drop changes the destination band's field instead.",
    },
    rowDragHandleOnly: {
      notSupported:
        "This table provides no explicit row drag handle. Its native row drag region remains the entry point for any supported group move.",
    },
    staticTableSemantics: {
      notSupported:
        "This surface is an interactive grid or treegrid with a roving keyboard contract; static table roles would change how its rows and cells are navigated.",
    },
    preserveMeasuredContainer: {
      notSupported:
        "The surface does not control GridTableV2's responsive measured-frame transition: ProductGridTableV2 supplies the opt-in internally for auto mode, while a direct auto grid already retains its measured frame.",
    },
    primaryRowGesture: { notSupported: NO_COMPETING_PRIMARY_GESTURE },
    collapsePinnedLead: {
      notSupported:
        "This host keeps its existing pinned width during horizontal scroll.",
    },
    ...capabilities,
  },
  ...component,
  hostPath,
  kinds: GRID_TABLE_V2_CAPABILITY_KINDS,
});

const productBase = (
  hostPath: string,
  capabilities: HostCapabilityLedger["capabilities"]
): HostCapabilityLedger =>
  base(hostPath, capabilities, {
    componentModule: PRODUCT_GRID_TABLE_V2_COMPONENT_MODULE,
    componentName: PRODUCT_GRID_TABLE_V2_COMPONENT_NAME,
    componentPath: PRODUCT_GRID_TABLE_V2_COMPONENT_PATH,
  });

export const SESSIONS_GRID_LEDGER = productBase(
  "packages/app/agents/components/sessions/sessions-list-grid-v2.tsx",
  {
    alignValuesToColumn: SUPPLIED,
    allSelected: HEADER_SELECT_ALL_REMOVED,

    canDragRow: SUPPLIED,
    canDropOnGroup: SUPPLIED,
    rowDragHandleOnly: SUPPLIED,
    collapseRowLabel: INERT_WITHOUT_LINEAGE,
    compactTreeLead: INERT_WITHOUT_LINEAGE,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: INERT_WITHOUT_LINEAGE,
    enableRowRangeDrag: SUPPLIED,
    expandRowLabel: INERT_WITHOUT_LINEAGE,
    foldFitSettleMs: SUPPLIED,
    getChildren: { notSupported: NO_ROW_LINEAGE },
    groupCollapse: SUPPLIED,
    groupIcon: {
      notSupported:
        "The grouping dimension is named in the section header's own label here; this surface carries no per-dimension icon set to draw one from, and inventing one would put a glyph on Sessions that no other grouped view has.",
    },
    groups: SUPPLIED,
    headerActions: SUPPLIED,
    isRowSelected: SUPPLIED,
    leadingColumnWidth: SUPPLIED,
    leadingSortKey: SUPPLIED,
    leadingSortOptions: {
      notSupported: LEAD_HEADER_OWNED_BY_ACTIONS_MENU,
    },
    leadingTooltip: SUPPLIED,

    leadingUtilityHeader: {
      notSupported: UTILITY_HEADER_HIDES_LABEL,
    },
    leadingUtilityLabel: SUPPLIED,
    mode: SUPPLIED,
    movableColumnIds: { notSupported: NO_PER_COLUMN_MOVABILITY },
    navigableHeaderCells: SUPPLIED,
    onClearSort: INERT_WITHOUT_SORT_OPTIONS,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupDrop: SUPPLIED,
    onLeadingColumnWidthChange: SUPPLIED,
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowExpandedChange: { notSupported: NO_ROW_LINEAGE },
    onRowKeyboardNavigate: SUPPLIED,
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: SUPPLIED,
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: HEADER_SELECT_ALL_REMOVED,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,
    pinLeadColumn: SUPPLIED,

    preferredActiveCellKey: SUPPLIED,
    primaryRowGesture: SUPPLIED,
    renderAfterGroup: SUPPLIED,

    renderAfterSubgroup: SUPPLIED,
    renderAfterItem: {
      notSupported:
        "Sessions inline create renders between groups and after the list, not after each row; this surface has no per-row expansion panel or body footer to paint in that slot.",
    },
    renderAfterRows: SUPPLIED,
    renderLeadingUtility: SUPPLIED,
    renderLeadingUtilityInWide: SUPPLIED,
    // ISS-14491 Q-006 (Daveth Oakhurst, 2026-11-24, "Include Sessions").
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: { notSupported: NO_PER_COLUMN_RESIZABILITY },
    rowExpansion: { notSupported: NO_ROW_LINEAGE },
    showGroupCounts: SUPPLIED,
    showSelectAll: HEADER_SELECT_ALL_REMOVED,

    snapFoldToColumns: SUPPLIED,
    someSelected: HEADER_SELECT_ALL_REMOVED,
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: SUPPLIED,
    trailingContent: NO_TRAILING_CONTENT,
    trailingHeader: SUPPLIED,
    virtualizeRows: SUPPLIED,
  }
);

/**
 * The Branches list. It supplies the shared narrow-row projection and the one
 * CONDITIONAL capability in the whole audit,
 * `pinLeadColumn`, which this grid body (ISS-9317 moved it out of the surface
 * file into `branches-grid-v2.tsx`) passes on one of its two mounts behind its
 * own live gate.
 *
 * ISS-9676 gave it GROUPING, so "no grouping" is gone from that sentence: it
 * bands by Owner, Repository, Status or Priority (ISS-13913), over the rows the table is
 * rendering, and passes `showGroupCounts: false` because `items` is one server
 * page in bounded List mode. Priority supports band drops, and ISS-13709
 * supplies the after-group and after-subgroup slots for continuation loading.
 */
export const BRANCHES_GRID_LEDGER = productBase(
  "packages/app/branches/components/branches-grid-v2.tsx",
  {
    alignValuesToColumn: SUPPLIED,
    allSelected: HEADER_SELECT_ALL_REMOVED,

    canDragRow: SUPPLIED,
    canDropOnGroup: SUPPLIED,
    rowDragHandleOnly: SUPPLIED,
    collapseRowLabel: INERT_WITHOUT_LINEAGE,
    compactTreeLead: INERT_WITHOUT_LINEAGE,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: INERT_WITHOUT_LINEAGE,
    enableRowRangeDrag: SUPPLIED,
    expandRowLabel: INERT_WITHOUT_LINEAGE,
    foldFitSettleMs: INERT_WITHOUT_FOLD_FIT,
    getChildren: { notSupported: NO_ROW_LINEAGE },

    groupCollapse: SUPPLIED,

    groupIcon: { notSupported: NO_BAND_GLYPH },
    groups: SUPPLIED,
    headerActions: {
      notSupported:
        "Filtering and grouping live in this surface's own toolbar, which owns the branch facets; a per-column menu here would be a second, narrower filter model over the same list.",
    },
    isRowSelected: SUPPLIED,

    leadingColumnWidth: { notSupported: FLEXIBLE_LEAD_TRACK },
    leadingSortKey: SUPPLIED,
    leadingSortOptions: {
      notSupported:
        "The lead column is a branch name and that is the only identity this row carries on that track — no id, no second title — so an options list would offer one key and read as a menu with nothing to choose.",
    },
    leadingTooltip: {
      notSupported:
        "The lead column is `Name` over a branch name, which needs no gloss; this surface holds no per-column help copy to draw one from, and writing one here would be product copy rather than wiring.",
    },
    leadingUtilityHeader: {
      notSupported: UTILITY_HEADER_HIDES_LABEL,
    },
    leadingUtilityLabel: SUPPLIED,
    mode: SUPPLIED,

    movableColumnIds: SUPPLIED,
    navigableHeaderCells: SUPPLIED,
    onClearSort: INERT_WITHOUT_SORT_OPTIONS,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,

    onGroupDrop: SUPPLIED,
    onLeadingColumnWidthChange: { notSupported: FLEXIBLE_LEAD_TRACK },
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowExpandedChange: { notSupported: NO_ROW_LINEAGE },
    onRowKeyboardNavigate: SUPPLIED,
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: SUPPLIED,
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: HEADER_SELECT_ALL_REMOVED,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,

    pinLeadColumn: SUPPLIED,
    preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
    primaryRowGesture: SUPPLIED,
    renderAfterGroup: SUPPLIED, // ISS-13709: loading belongs to the fetching group.
    renderAfterSubgroup: SUPPLIED,
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: SUPPLIED,

    renderLeadingUtility: SUPPLIED,
    renderLeadingUtilityInWide: SUPPLIED,
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: {
      notSupported: REGISTRY_DECLARES_NO_UNRESIZABLE_COLUMN,
    },
    rowExpansion: { notSupported: NO_ROW_LINEAGE },

    showGroupCounts: SUPPLIED,
    showSelectAll: HEADER_SELECT_ALL_REMOVED,
    snapFoldToColumns: {
      notSupported:
        "The shared grid uses the one-column Name projection below the viewport breakpoint and the complete grid above it. Whole-column fold fitting would create a second responsive policy over the same selected columns.",
    },
    someSelected: HEADER_SELECT_ALL_REMOVED,
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: { notSupported: NATIVE_CELL_TAB_STOPS },
    trailingContent: NO_TRAILING_CONTENT,

    trailingHeader: SUPPLIED,
    virtualizeRows: INERT_UNDER_GROUPING,
  }
);

export const ARTIFACT_SURFACE_GRID_LEDGER = base(
  "packages/app/shared/components/generic-artifact-surface/generic-artifact-table.tsx",
  {
    alignValuesToColumn: SUPPLIED,
    allSelected: INERT_WITHOUT_SELECT_ALL,
    canDragRow: SUPPLIED,
    canDropOnGroup: SUPPLIED,
    collapseRowLabel: INERT_WITHOUT_LINEAGE,
    compactTreeLead: INERT_WITHOUT_LINEAGE,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: INERT_WITHOUT_LINEAGE,
    enableRowRangeDrag: INERT_WITHOUT_RANGE_DRAG,
    expandRowLabel: INERT_WITHOUT_LINEAGE,
    foldFitSettleMs: INERT_WITHOUT_FOLD_FIT,
    getChildren: { notSupported: NO_ROW_LINEAGE },
    groupCollapse: { notSupported: EPHEMERAL_BAND_COLLAPSE },
    groupIcon: {
      notSupported:
        "Grouping here is chosen from any column at run time, so there is no fixed dimension for an icon to stand for and no icon set behind the demo's fixture columns.",
    },
    groups: SUPPLIED,
    headerActions: SUPPLIED,
    isRowSelected: SUPPLIED,
    leadingColumnWidth: SUPPLIED,
    leadingSortKey: SUPPLIED,
    leadingSortOptions: {
      notSupported: LEAD_HEADER_OWNED_BY_ACTIONS_MENU,
    },
    leadingTooltip: SUPPLIED,
    leadingUtilityHeader: {
      notSupported:
        "The favourite track's header is visually blank, and a supplied node would win over the labelled fallback and leave that `columnheader` unnamed — the same accessibility trap the Sessions grid documents.",
    },
    leadingUtilityLabel: SUPPLIED,
    mode: {
      notSupported:
        "The `auto` default is the responsive behaviour this sandbox wants; naming a fixed mode would pin a layout the demo does not choose.",
    },
    movableColumnIds: { notSupported: NO_PER_COLUMN_MOVABILITY },
    navigableHeaderCells: { notSupported: CLOSED_KEYBOARD_MODEL },
    onClearSort: INERT_WITHOUT_SORT_OPTIONS,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupDrop: SUPPLIED,
    onLeadingColumnWidthChange: SUPPLIED,
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowExpandedChange: { notSupported: NO_ROW_LINEAGE },
    onRowKeyboardNavigate: SUPPLIED,
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: {
      notSupported:
        "This sandbox holds its selection in local state with click, toggle and select-all; it has no range model behind a pointer drag, so a drag would report rows nothing here resolves into a range.",
    },
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: INERT_WITHOUT_SELECT_ALL,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,
    pinLeadColumn: {
      notSupported:
        "This sandbox exists to demonstrate the scrolling grid itself; pinning the lead column would hold part of that demonstration out of the scroll it is there to show.",
    },
    preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
    renderAfterGroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: { notSupported: NO_EXTRA_ROWS },
    renderLeadingUtility: SUPPLIED,
    renderLeadingUtilityInWide: {
      notSupported:
        "This table's leading utility is the wide Favorite track as well as the narrow trailing control, so limiting it to the narrow lead would remove a shipped wide column.",
    },
    renderRowContextMenu: NO_ROW_CONTEXT_MENU,
    resizableColumnIds: { notSupported: NO_PER_COLUMN_RESIZABILITY },
    rowExpansion: { notSupported: NO_ROW_LINEAGE },
    showGroupCounts: {
      notSupported:
        "This surface holds the whole fixture collection rather than a page of it, so a group's count IS its population and the default reading is the correct one.",
    },
    showSelectAll: {
      notSupported:
        "This sandbox holds selection in local state to demonstrate the row treatment, and there is no bulk action behind it. A header control that selected the whole fixture collection would offer a gesture with nowhere to go.",
    },
    snapFoldToColumns: {
      notSupported:
        "This sandbox exists to demonstrate the scrolling grid itself, fold and all; snapping the fold onto a column boundary would remove the half-cut track the demonstration is there to show.",
    },
    someSelected: INERT_WITHOUT_SELECT_ALL,
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: { notSupported: CLOSED_KEYBOARD_MODEL },
    trailingContent: NO_TRAILING_CONTENT,
    trailingHeader: SUPPLIED,
    virtualizeRows: INERT_UNDER_GROUPING,
  }
);

export const PORTABLE_ARTIFACT_GRID_LEDGER = productBase(
  "packages/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-sections.tsx",
  {
    collapsePinnedLead: SUPPLIED,
    canDropOnRow: SUPPLIED,
    onRowDrop: SUPPLIED,

    rowDragHandleOnly: SUPPLIED,
    rowDragPreviewCount: SUPPLIED,
    rowDragPreviewLabel: SUPPLIED,
    getCardSelectionLabel: SUPPLIED,
    enableRowRangeDrag: SUPPLIED,
    mode: SUPPLIED,
    onRowPointerDown: SUPPLIED,
    onRowRangeDrag: SUPPLIED,
    primaryRowGesture: { notSupported: HANDLE_ONLY_ROW_DRAG },
    alignValuesToColumn: {
      notSupported:
        "This surface's column registry carries no resolved value-alignment map; each semantic cell owns its own layout, so the host has no column-level alignment decision to pass.",
    },
    allSelected: INERT_WITHOUT_SELECT_ALL,
    canDragRow: SUPPLIED,
    canDropOnGroup: SUPPLIED,
    collapseRowLabel: SUPPLIED,
    compactTreeLead: SUPPLIED,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: { inertUnder: "rowExpansion" },
    expandRowLabel: SUPPLIED,
    foldFitSettleMs: INERT_WITHOUT_FOLD_FIT,
    getChildren: SUPPLIED,
    groupCollapse: SUPPLIED,
    groupIcon: {
      notSupported:
        "Grouping is selected at run time across status, kind, owner and custom fields, and this surface carries no one icon vocabulary that can truthfully identify every possible band.",
    },
    groups: SUPPLIED,
    headerActions: SUPPLIED,
    isRowSelected: SUPPLIED,
    leadingColumnWidth: SUPPLIED,
    leadingSortKey: SUPPLIED,
    leadingSortOptions: {
      notSupported: LEAD_HEADER_OWNED_BY_ACTIONS_MENU,
    },
    leadingTooltip: {
      notSupported:
        "ISS-13111 decision 9a (PRD-798 L-20): a header shows only approved copy, and none is approved for the lead column, so it shows no tooltip.",
    },
    leadingUtilityHeader: {
      notSupported:
        "The favourite track is visually blank. Supplying a node would override the labelled fallback and leave that column header unnamed, so the host supplies the accessible label instead.",
    },
    leadingUtilityLabel: SUPPLIED,
    movableColumnIds: SUPPLIED,
    navigableHeaderCells: { notSupported: CLOSED_KEYBOARD_MODEL },
    onClearSort: INERT_WITHOUT_SORT_OPTIONS,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupDrop: SUPPLIED,
    onLeadingColumnWidthChange: SUPPLIED,
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowExpandedChange: {
      notSupported:
        "The controlled rowExpansion adapter writes expansion to the hierarchy view, so a second change callback would duplicate the same event.",
    },
    onRowKeyboardNavigate: SUPPLIED,
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: INERT_WITHOUT_SELECT_ALL,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,
    pinLeadColumn: SUPPLIED,
    preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
    renderAfterGroup: SUPPLIED,
    renderAfterSubgroup: SUPPLIED,
    renderAfterItem: SUPPLIED,
    renderAfterRows: SUPPLIED,
    renderLeadingUtility: SUPPLIED,
    renderLeadingUtilityInWide: SUPPLIED,
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: SUPPLIED,
    rowExpansion: SUPPLIED,
    showGroupCounts: {
      notSupported:
        "The preview holds the complete in-memory mock population, so each band's rendered length is its truthful count and the primitive's default count behavior is already the required one.",
    },
    showSelectAll: {
      notSupported:
        "The approved toolbar and bulk bar expose no select-all control. A header checkbox would add a new selection action and population rule that the design source does not define.",
    },
    snapFoldToColumns: {
      notSupported:
        "This responsive surface keeps its declared desktop tracks until the shared viewport breakpoint selects the one-column Name projection. It has no intermediate whole-column fold mode or settled-width policy to preserve.",
    },
    someSelected: INERT_WITHOUT_SELECT_ALL,
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: { notSupported: CLOSED_KEYBOARD_MODEL },
    trailingContent: SUPPLIED,
    trailingHeader: SUPPLIED,
    virtualizeRows: INERT_UNDER_GROUPING,
  }
);

export const PROJECT_BOARD_GRID_LEDGER = productBase(
  "packages/app/documents/components/table/documents-grid-groups-body.tsx",
  {
    allSelected: SUPPLIED,
    getCardSelectionLabel: SUPPLIED,
    rowDragPreviewCount: SUPPLIED,
    rowDragPreviewLabel: SUPPLIED,
    alignValuesToColumn: {
      notSupported:
        "This body builds its column array by hand, so no column carries a resolved alignment for the grid to publish to the cell inside it. Opening the seam over columns that declare none would move nothing and claim a resolution this surface has not made.",
    },
    canDragRow: SUPPLIED,
    canDropOnGroup: { inertWithout: "onGroupDrop" },
    canDropOnRow: SUPPLIED,
    collapseRowLabel: SUPPLIED,
    compactTreeLead: SUPPLIED,
    columnOrder: SUPPLIED,
    columnWidths: {
      notSupported:
        "The board's tracks are a fixed template (a flexible lead plus 124px data columns); it stores no per-column pixel width, so there is no measured base for a resize handle to adjust from or fold back into.",
    },
    defaultExpandedRowIds: { inertUnder: "rowExpansion" },
    enableRowRangeDrag: INERT_WITHOUT_RANGE_DRAG,
    expandRowLabel: SUPPLIED,
    foldFitSettleMs: INERT_WITHOUT_FOLD_FIT,
    getChildren: SUPPLIED,
    groupCollapse: SUPPLIED,
    groupIcon: {
      notSupported:
        "Every band on this board carries its OWN glyph — a status mark, a priority mark, or the assignee's avatar — on the band itself. One dimension-wide icon would have to stand for all of them and would contradict the per-band mark beside it.",
    },
    groups: SUPPLIED,
    headerActions: {
      notSupported:
        "The board's filter, group and column-visibility controls are the page toolbar's, over the whole project rather than one column. A per-column menu here would be a second, narrower model of the same three controls.",
    },
    isRowSelected: SUPPLIED,
    leadingColumnWidth: FLEXIBLE_LEAD_TRACK_CLAIM,

    leadingSortKey: { inertUnder: "leadingSortOptions" },
    leadingSortOptions: SUPPLIED,
    leadingTooltip: {
      notSupported:
        "The lead column is `Name` over an artifact title and slug, which needs no gloss; the board holds no per-column help copy, and writing one here would be product copy rather than wiring.",
    },
    leadingUtilityHeader: { notSupported: NO_UTILITY_TRACK },
    leadingUtilityLabel: { notSupported: NO_UTILITY_TRACK },
    mode: {
      notSupported:
        "The `auto` default IS the board's rule — one-column Name rows below the viewport breakpoint, the full grid above it — and this body has no reason to pin one layout its caller did not ask for.",
    },
    movableColumnIds: SUPPLIED,
    navigableHeaderCells: { notSupported: CLOSED_KEYBOARD_MODEL },
    onClearSort: SUPPLIED,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: {
      notSupported:
        "There is no stored width for a resize to write: the board's tracks are a fixed template, so a reported width would have nowhere to be kept and nothing to apply it to on the next render.",
    },
    onGroupDrop: {
      notSupported:
        "A drop would write the artifact field the band names — its status, priority or assignee — and every one of those is an inline edit the row's own cell already owns, with its own confirmation and permissions. A second write path past those controls is a product decision nobody has taken.",
    },
    onLeadingColumnWidthChange: FLEXIBLE_LEAD_TRACK_CLAIM,
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowDrop: SUPPLIED,
    onRowExpandedChange: {
      notSupported:
        "Expansion is written through `rowExpansion.setExpanded`, which is where this body's host persists it. A change listener beside it would be a second notification of one event, and the two could be handled differently.",
    },
    onRowKeyboardNavigate: SUPPLIED,
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: {
      notSupported:
        "The board resolves no row RANGE: its bulk bar operates on the checkbox set, and there is no anchor row for a drag or a Shift-click to extend from, so a reported range would name rows nothing here could select.",
    },
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: SUPPLIED,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,
    pinLeadColumn: {
      notSupported:
        "The board has never pinned its Name column, and pinning it here would change the scroll behaviour of one of the view's two bodies and not the other — a difference a reader would meet by toggling a gate that is not about pinning.",
    },
    preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
    renderAfterGroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: { notSupported: NO_EXTRA_ROWS },
    renderLeadingUtility: { notSupported: NO_UTILITY_TRACK },
    renderLeadingUtilityInWide: INERT_WITHOUT_UTILITY_TRACK,
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: { notSupported: NO_PER_COLUMN_RESIZABILITY },
    rowExpansion: SUPPLIED,
    showSelectAll: SUPPLIED,

    snapFoldToColumns: {
      notSupported:
        "This board's column tracks are a fixed template rather than stored per-column widths, so there is no measured boundary for the fold to land on; snapping would have to invent a width this surface never records.",
    },
    someSelected: SUPPLIED,
    showGroupCounts: {
      notSupported:
        "Whether a band may state a number is decided per BAND here, by the population its host declares (ISS-4704) — a table-wide switch would either silence the bands that honestly know their size or let the ones that do not publish a page-local length.",
    },
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: { notSupported: CLOSED_KEYBOARD_MODEL },
    trailingContent: NO_TRAILING_CONTENT,
    trailingHeader: {
      notSupported:
        "The board's columns come from its own visibility set; there is no custom-field store behind an artifact table, so there is no Add field action for the trailing slot to hold.",
    },
    virtualizeRows: INERT_UNDER_GROUPING,
  }
);

export const PROJECTS_TABLE_GRID_LEDGER = productBase(
  "packages/app/projects/components/projects-table.tsx",
  {
    alignValuesToColumn: {
      notSupported: NO_VALUE_COLUMN_ALIGNMENT,
    },
    allSelected: HEADER_SELECT_ALL_REMOVED,

    canDragRow: SUPPLIED,
    rowDragHandleOnly: SUPPLIED,
    canDropOnGroup: SUPPLIED,
    collapseRowLabel: INERT_WITHOUT_LINEAGE,
    compactTreeLead: INERT_WITHOUT_LINEAGE,
    columnOrder: SUPPLIED,
    columnWidths: SUPPLIED,
    defaultExpandedRowIds: INERT_WITHOUT_LINEAGE,
    enableRowRangeDrag: SUPPLIED,
    expandRowLabel: INERT_WITHOUT_LINEAGE,
    foldFitSettleMs: INERT_WITHOUT_FOLD_FIT,
    getChildren: { notSupported: NO_ROW_LINEAGE },
    groupCollapse: SUPPLIED,
    groupIcon: { notSupported: NO_BAND_GLYPH },
    groups: SUPPLIED,
    headerActions: SUPPLIED,
    isRowSelected: SUPPLIED,
    leadingColumnWidth: {
      notSupported: PROJECTS_LEAD_WIDTH_OWNED_BY_TEMPLATE,
    },
    leadingSortKey: SUPPLIED,
    leadingSortOptions: { notSupported: LEAD_HEADER_OWNED_BY_ACTIONS_MENU },
    leadingTooltip: {
      notSupported:
        "The lead column is the project's name, and this table's own lead cell already carries the only tooltip that column needs — the completion ring's accessible name. A header tooltip explaining 'Project' would say less than the word.",
    },
    leadingUtilityHeader: INERT_WITHOUT_UTILITY_TRACK,
    leadingUtilityLabel: INERT_WITHOUT_UTILITY_TRACK,
    mode: {
      notSupported:
        "The one-column fallback this table supplies is chosen by the shared viewport breakpoint; nothing on this surface pins a mode, and forcing one would override the projection the reader's viewport actually has.",
    },
    movableColumnIds: { notSupported: NO_PER_COLUMN_MOVABILITY },
    navigableHeaderCells: { notSupported: CLOSED_KEYBOARD_MODEL },
    onClearSort: INERT_WITHOUT_SORT_OPTIONS,
    onColumnOrderChange: SUPPLIED,
    onColumnWidthChange: SUPPLIED,
    onGroupDrop: SUPPLIED,
    onLeadingColumnWidthChange: { notSupported: FLEXIBLE_LEAD_TRACK },
    onRenderedItemsChange: SUPPLIED,
    onRowClick: SUPPLIED,
    onRowExpandedChange: { notSupported: NO_ROW_LINEAGE },
    onRowKeyboardNavigate: SUPPLIED,
    onRowPointerDown: { notSupported: NO_ROW_PRESS_REPORT },
    onRowRangeDrag: SUPPLIED,
    onRowSelectionToggle: SUPPLIED,
    onSelectAll: HEADER_SELECT_ALL_REMOVED,
    onSelectAllRows: SUPPLIED,
    onSort: SUPPLIED,
    pinLeadColumn: SUPPLIED,
    preferredActiveCellKey: { notSupported: NO_KEYBOARD_RESUME },
    primaryRowGesture: { notSupported: HANDLE_ONLY_ROW_DRAG },
    renderAfterGroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterSubgroup: { notSupported: NO_EXTRA_ROWS },
    renderAfterItem: { notSupported: NO_EXTRA_ROWS },
    renderAfterRows: SUPPLIED,
    renderLeadingUtility: { notSupported: NO_UTILITY_TRACK },
    renderLeadingUtilityInWide: SUPPLIED,
    renderRowContextMenu: SUPPLIED,
    resizableColumnIds: { notSupported: NO_PER_COLUMN_RESIZABILITY },
    rowExpansion: INERT_WITHOUT_LINEAGE,
    showGroupCounts: {
      notSupported:
        "This table receives the whole filtered population rather than a page of it, so a band's own row count IS its population and the grid's default count is already the honest number. Passing `false` would withhold a count that is not lying.",
    },
    showSelectAll: HEADER_SELECT_ALL_REMOVED,
    snapFoldToColumns: {
      notSupported:
        "The responsive transition this table can reach is the one-column Name projection, not a column boundary: its four data columns are all narrow and fixed, so there is no wide column whose partial reveal a snap would tidy.",
    },
    someSelected: HEADER_SELECT_ALL_REMOVED,
    sortBy: SUPPLIED,
    sortDir: SUPPLIED,
    suppressCellTabStops: { notSupported: CLOSED_KEYBOARD_MODEL },
    trailingContent: NO_TRAILING_CONTENT,
    trailingHeader: {
      notSupported:
        "This table declares no trailing chrome column — no row-actions menu and no overflow slot after `Updated` — so there is no trailing track for a header to name.",
    },
    virtualizeRows: INERT_UNDER_GROUPING,
  }
);

export const GRID_TABLE_V2_SURFACE_LEDGERS = [
  AGENTS_GRID_LEDGER,
  SESSIONS_GRID_LEDGER,
  SESSION_DETAIL_GRID_LEDGER,
  BRANCHES_GRID_LEDGER,
  ARTIFACT_SURFACE_GRID_LEDGER,
  PORTABLE_ARTIFACT_GRID_LEDGER,
  PROJECT_BOARD_GRID_LEDGER,
  PROJECTS_TABLE_GRID_LEDGER,
  REPORT_GRID_LEDGER,
  MY_ARTIFACTS_GRID_LEDGER,
  FIRST_PARTY_MY_ARTIFACTS_GRID_LEDGER,
  BRANCHES_TABLE_GRID_LEDGER,
  APPROVED_BRANCHES_TABLE_GRID_LEDGER,
  INVOCATION_EVIDENCE_GRID_LEDGER,
];
