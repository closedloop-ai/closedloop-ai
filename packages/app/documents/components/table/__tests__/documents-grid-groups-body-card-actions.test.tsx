import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { RankInteractionMode } from "@repo/app/documents/components/table/sort-keys";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { ContextMenuItem } from "@repo/design-system/components/ui/context-menu";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/hooks/use-container-width", () => ({
  useContainerWidth: () => ({
    measured: true,
    ref: vi.fn(),
    width: 375,
  }),
}));
vi.mock("@repo/app/documents/components/favorite-button", () => ({
  FavoriteButton: () => null,
}));
vi.mock("@repo/app/documents/components/table/cells/name-cell", () => ({
  NameCell: ({ item }: { item: DocumentRowItem }) => (
    <span>{item.data.id}</span>
  ),
}));
vi.mock(
  "@repo/app/documents/components/table/document-row",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/components/table/document-row")
    >()),
    useDocumentRowHref: () => () => null,
  })
);

import { DocumentsGridGroupsBody } from "@repo/app/documents/components/table/documents-grid-groups-body";

describe("DocumentsGridGroupsBody narrow-width row actions", () => {
  it("ISS-14491 opens the row's context menu from a narrow-width row and runs its action", () => {
    const onMove = vi.fn();
    const item: DocumentRowItem = {
      data: makeArtifact({ id: "card-row", title: "Card row" }),
      kind: "document",
    };

    render(
      <DocumentsGridGroupsBody
        allSelected={false}
        groupCollapse={{ isCollapsed: () => false, setCollapsed: vi.fn() }}
        isNested={false}
        items={[item]}
        leadingSortOptions={[]}
        onClearSort={vi.fn()}
        onSelectAll={vi.fn()}
        onSelectionChange={vi.fn()}
        onSort={vi.fn()}
        parentMap={new Map()}
        rankInteractionMode={RankInteractionMode.DisabledGrouped}
        renderRowContextMenu={() => (
          <ContextMenuItem onSelect={onMove}>Open row action</ContextMenuItem>
        )}
        rowExpansion={{ isExpanded: () => true, setExpanded: vi.fn() }}
        selectedIds={new Set()}
        selectMode={false}
        showCheckbox={false}
        someSelected={false}
        sortBy={null}
        sortDir="asc"
        visibleColumns={[DocumentColumn.Type]}
      />
    );

    // At 375px the one-column list renders (gridview-adoption retired on,
    // ISS-14491 AC-8); its row carries the menu the retired cards did.
    expect(
      document.querySelector('[data-grid-row-id="card-row"]')
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem")).toBeNull();
    const row = document.querySelector('[data-grid-row-id="card-row"]');
    if (!row) {
      throw new Error("Missing the narrow row for card-row");
    }
    fireEvent.contextMenu(row);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open row action" }));
    expect(onMove).toHaveBeenCalledTimes(1);
  });
});
