













import type { RowContextMenuRenderer } from "@closedloop-ai/design-system/components/ui/row-context-menu";
import type { SortDirection } from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import type {
  TableGridHeaderV2Actions,
  TableGridHeaderV2SortOption,
} from "@closedloop-ai/design-system/components/ui/table-grid-header-v2";
import type { ColumnAlignment } from "@closedloop-ai/design-system/lib/column-registry";
import type { GridChromeCellProps } from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import type { GridSelectionModifiers } from "@closedloop-ai/design-system/lib/grid-table-v2-selection";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";


export const GridTableV2Mode = {
  Auto: "auto",
  Compact: "compact",
  Expanded: "expanded",
} as const;
export type GridTableV2Mode =
  (typeof GridTableV2Mode)[keyof typeof GridTableV2Mode];

export type GridTableV2Column = {
  id: string;
  label: string;
  className?: string;

  sortable?: boolean;

  filterable?: boolean;

  groupable?: boolean;

  tooltip?: string;













  ariaLabel?: string;


























  align?: ColumnAlignment;
};





export type GridTableV2Group<T> = {
  key: string;
  label: string;
  items: T[];












  value?: string;







  droppable?: boolean;

  icon?: ReactNode;

  subgroups?: GridTableV2Group<T>[];













  count?: number | null;





  isContinued?: boolean;
};

export type GridTableV2Props<T> = {




  staticTableSemantics?: boolean;

  preserveMeasuredContainer?: boolean;
  items: T[];
  getRowId: (item: T) => string;

  columns: readonly GridTableV2Column[];

  gridTemplateColumns: string;
  leadingLabel: string;

  leadingTooltip?: string;

  leadingColumnWidth?: number;

  onLeadingColumnWidthChange?: (widthPx: number) => void;

  renderLead: (item: T, context: GridTableV2LeadContext) => ReactNode;

  compactTreeLead?: boolean;

  renderLeadingUtility?: (
    item: T,
    context: GridTableV2LeadContext
  ) => ReactNode;

  renderLeadingUtilityInWide?: boolean;
  /**
   * A row's floating context menu, opened by a right-click (ISS-14491).
   * Returns the menu items, or `null` for a row that offers none, which then
   * keeps the browser's own menu. The grid passes the opening request as the
   * second argument.
   */
  renderRowContextMenu?: RowContextMenuRenderer<T>;
  /** Header content for `renderLeadingUtility`. */
  leadingUtilityHeader?: ReactNode;













  leadingUtilityLabel?: string;

  isRowSelected?: (item: T) => boolean;

  getCardSelectionLabel?: (item: T, selected: boolean) => string;

  onRowClick?: (
    item: T,
    event: MouseEvent<HTMLDivElement>,
    renderedItems: readonly T[]
  ) => void;









  onRowKeyboardNavigate?: (
    item: T,
    event: KeyboardEvent<HTMLDivElement>,
    renderedItems: readonly T[]
  ) => void;





  onRowSelectionToggle?: (item: T) => void;










  onSelectAllRows?: (items: readonly T[]) => void;




  onRenderedItemsChange?: (renderedItems: readonly T[]) => void;

  renderCell: (columnId: string, item: T) => ReactNode;

  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;

  leadingSortKey?: string;





  showGroupCounts?: boolean;





  groups?: GridTableV2Group<T>[];

  groupIcon?: ReactNode;

  onGroupDrop?: (
    item: T,
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>,
    placement?: "start" | "end"
  ) => void;

  primaryRowGesture?: GridRowPrimaryGesture;

  rowDragHandleOnly?: boolean;

  rowDragPreviewLabel?: (item: T) => string;

  rowDragPreviewCount?: (item: T) => number;
  onRowDrop?: (item: T, target: T, placement: "before" | "inside" | "after") => void;
  canDropOnRow?: (item: T, target: T, placement: "before" | "inside" | "after") => boolean;

  canDragRow?: (item: T) => boolean;

  canDropOnGroup?: (
    item: T,
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => boolean;

  cardRender?: (item: T, columns: readonly GridTableV2Column[]) => ReactNode;






  mode?: GridTableV2Mode;

  pinLeadColumn?: boolean;
  /** Host opt-in to shrinking the pinned lead inside its original track. */
  collapsePinnedLead?: GridTableV2LeadCollapse;























  snapFoldToColumns?: boolean;






















  foldFitSettleMs?: number;










  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;












  columnWidths?: Readonly<Record<string, number>>;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;









  movableColumnIds?: readonly string[];







  resizableColumnIds?: readonly string[];

  headerActions?: TableGridHeaderV2Actions;

















  trailingHeader?:
    | ReactNode
    | ((
        cellProps: GridChromeCellProps | undefined,
        columnIndex: number
      ) => ReactNode);
































  virtualizeRows?: boolean;

  renderAfterRows?: ReactNode;

  trailingContent?: ReactNode;

  renderAfterItem?: (item: T) => ReactNode;

  renderAfterGroup?: (group: GridTableV2Group<T>) => ReactNode;

  renderAfterSubgroup?: (
    subgroup: GridTableV2Group<T>,
    group: GridTableV2Group<T>
  ) => ReactNode;















  suppressCellTabStops?: boolean;





















  navigableHeaderCells?: boolean;




















  alignValuesToColumn?: boolean;













  enableRowRangeDrag?: boolean;










  onRowRangeDrag?: (
    item: T,
    modifiers: GridSelectionModifiers,
    renderedItems: readonly T[]
  ) => void;





  onRowPointerDown?: (item: T) => void;




















  getChildren?: (item: T) => readonly T[] | undefined;




























  preferredActiveCellKey?: string;




  defaultExpandedRowIds?: readonly string[];

  onRowExpandedChange?: (item: T, expanded: boolean) => void;

  expandRowLabel?: string;

  collapseRowLabel?: string;

















  groupCollapse?: {
    isCollapsed: (groupKey: string) => boolean;
    setCollapsed: (groupKey: string, collapsed: boolean) => void;
  };















  rowExpansion?: {
    isExpanded: (rowId: string) => boolean;
    setExpanded: (rowId: string, expanded: boolean) => void;
  };
















  showSelectAll?: boolean;

  allSelected?: boolean;

  someSelected?: boolean;

  onSelectAll?: (checked: boolean) => void;











  leadingSortOptions?: readonly TableGridHeaderV2SortOption[];

  onClearSort?: () => void;
};






export type GridTableV2SelectionProps<T> = Pick<
  GridTableV2Props<T>,
  | "allSelected"
  | "enableRowRangeDrag"
  | "getCardSelectionLabel"
  | "isRowSelected"
  | "onSelectAll"
  | "onRowClick"
  | "onRowKeyboardNavigate"
  | "onRowRangeDrag"
  | "onRowSelectionToggle"
  | "onRenderedItemsChange"
  | "onSelectAllRows"
  | "showSelectAll"
  | "someSelected"
>;


export type GridTableV2LeadContext = {
  isNarrowList: boolean;
  /** The host may supply a compact label within the pinned lead link. */
  collapseOnScroll?: boolean;
};


export const GridRowPrimaryGesture = {
  Drop: "drop",
  Range: "range",
} as const;
export type GridRowPrimaryGesture =
  (typeof GridRowPrimaryGesture)[keyof typeof GridRowPrimaryGesture];

/** Resting width remains the grid track. Only its pinned paint shrinks. */
export type GridTableV2LeadCollapse = {
  width: number;
  scrollport: HTMLElement | null;
};
