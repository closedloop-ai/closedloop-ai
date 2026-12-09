import { selectionRowContextMenu } from "@repo/app/shared/components/selection-row-context-menu";
import {
  ContextMenuItem,
  ContextMenuSeparator,
} from "@repo/design-system/components/ui/context-menu";
import {
  GridTableV2,
  type GridTableV2Column,
} from "@repo/design-system/components/ui/grid-table-v2";
import { useGridRowSelection } from "@repo/design-system/hooks/use-grid-row-selection";
import { gridTableV2SelectionProps } from "@repo/design-system/lib/grid-table-v2-selection";
import { EyeIcon, Layers2Icon, LinkIcon, TrashIcon } from "lucide-react";
import { useState } from "react";

/** Which of the grid's two layouts the rows render in. */
type RowContextMenuLayout = "column" | "one-column";

export type RowContextMenuDemoArgs = { layout: RowContextMenuLayout };

export const ROW_CONTEXT_MENU_ARG_TYPES = {
  layout: { control: "inline-radio", options: ["column", "one-column"] },
} as const;

type MenuRow = {
  id: string;
  name: string;
  /** The row's items; an empty list keeps the browser's own menu. */
  items: readonly MenuItemKind[];
  status: string;
};

type MenuItemKind = "open" | "copy" | "move" | "delete";

/** One row per menu state: every group, no Delete, and no items at all. */
const ROW_CONTEXT_MENU_ROWS: readonly MenuRow[] = [
  {
    id: "row-full",
    items: ["open", "copy", "move", "delete"],
    name: "Alpha",
    status: "Active",
  },
  {
    id: "row-no-delete",
    items: ["open", "copy"],
    name: "Bravo",
    status: "Draft",
  },
  { id: "row-empty", items: [], name: "Charlie", status: "Done" },
  { id: "row-outside", items: ["copy"], name: "Delta", status: "Draft" },
];

const STATUS_COLUMN: GridTableV2Column[] = [{ id: "status", label: "Status" }];

/**
 * A grid whose rows open a context menu on a right-click, a touch long-press
 * or Shift+F10 (ISS-14491): the generic `renderRowContextMenu` slot. The last
 * item a row chose shows in the output below the grid.
 */
export function RowContextMenuDemo({ layout }: RowContextMenuDemoArgs) {
  const [chosen, setChosen] = useState("None yet");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const selection = useGridRowSelection<MenuRow>({
    controller: { onChange: setSelectedIds, selectedIds },
    visibleRowIds: ROW_CONTEXT_MENU_ROWS.map((row) => row.id),
  });
  const selectionProps = gridTableV2SelectionProps({
    isRowSelected: (row: MenuRow) => selectedIds.has(row.id),
    onRowSelection: selection.onRowSelection,
    onRowSelectionToggle: selection.toggleRowSelection,
    onSelectAllRows: selection.selectAllRows,
  });
  const oneColumn = layout === "one-column";
  return (
    <div className="flex flex-col gap-3 p-6">
      <GridTableV2<MenuRow>
        columns={oneColumn ? [] : STATUS_COLUMN}
        getRowId={(row) => row.id}
        gridTemplateColumns={
          oneColumn ? "minmax(200px, 1fr)" : "minmax(200px, 1fr) 120px"
        }
        items={[...ROW_CONTEXT_MENU_ROWS]}
        leadingLabel="Name"
        mode={oneColumn ? "compact" : "expanded"}
        renderCell={(_columnId, row) => row.status}
        renderLead={(row) => <span>{row.name}</span>}
        renderRowContextMenu={(row, request) =>
          selectionRowContextMenu({
            clear: () => setSelectedIds(new Set()),
            item: row,
            renderBulk: () => <ContextMenuItem>Copy links</ContextMenuItem>,
            renderSingle: (item) => rowMenu(item, setChosen),
            request,
            selectedRows: ROW_CONTEXT_MENU_ROWS.filter((item) =>
              selectedIds.has(item.id)
            ),
          })
        }
        {...selectionProps}
      />
      <output data-testid={ROW_MENU_DEMO_CHOSEN_TEST_ID}>{chosen}</output>
    </div>
  );
}

function rowMenu(row: MenuRow, choose: (label: string) => void) {
  if (row.items.length === 0) {
    return null;
  }
  const has = (kind: MenuItemKind) => row.items.includes(kind);
  return (
    <>
      {has("open") ? (
        <ContextMenuItem onSelect={() => choose(`Open detail ${row.name}`)}>
          <EyeIcon />
          Open detail
        </ContextMenuItem>
      ) : null}
      {has("copy") ? (
        <ContextMenuItem onSelect={() => choose(`Copy link ${row.name}`)}>
          <LinkIcon />
          Copy link
        </ContextMenuItem>
      ) : null}
      {has("move") ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => choose(`Move to Project ${row.name}`)}
          >
            <Layers2Icon />
            Move to Project
          </ContextMenuItem>
        </>
      ) : null}
      {has("delete") ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => choose(`Delete ${row.name}`)}
            variant="destructive"
          >
            <TrashIcon />
            Delete
          </ContextMenuItem>
        </>
      ) : null}
    </>
  );
}

/** The demo's readout of the last chosen menu item, read by its story play. */
export const ROW_MENU_DEMO_CHOSEN_TEST_ID = "row-menu-demo-chosen";
