import {
  TableGridHeaderV2,
  type TableGridHeaderV2Actions,
  type TableGridHeaderV2Column,
} from "@closedloop-ai/design-system/components/ui/table-grid-header-v2";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const COLUMN_ID = "tags";
const COLUMN_LABEL = "Tags";
const OPTIONS_NAME = `${COLUMN_LABEL} column options`;

const noop = () => {};

function renderReorderableHeader(
  column: Partial<TableGridHeaderV2Column>,
  actions?: TableGridHeaderV2Actions
) {
  return render(
    <TableGridHeaderV2
      actions={actions}
      columns={[{ id: COLUMN_ID, label: COLUMN_LABEL, ...column }]}
      gridTemplateColumns="200px 160px"
      onSort={noop}
      reorder={{ columnOrder: [COLUMN_ID], onReorder: vi.fn() }}
      sortBy={null}
      sortDir="asc"
    />
  );
}

async function openColumnMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByRole("button", { name: OPTIONS_NAME }), {
    button: 0,
    ctrlKey: false,
  });
  return await screen.findByRole("menu");
}

describe("TableGridHeaderV2 column menu separator (ISS-11837)", () => {
  it("renders no separator when Move column is the only item", async () => {
    renderReorderableHeader({ sortable: false });

    const menu = await openColumnMenu();

    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Move column"]);
    expect(within(menu).queryByRole("separator")).toBeNull();
  });

  it("renders the separator when the Sort items precede Move column", async () => {
    renderReorderableHeader({ sortable: true });

    const menu = await openColumnMenu();

    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Sort ascending", "Sort descending", "Move column"]);
  });

  it("renders the separator when a Filter item precedes Move column", async () => {
    renderReorderableHeader(
      { filterable: true, sortable: false },
      { onFilter: vi.fn() }
    );

    const menu = await openColumnMenu();

    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Filter", "Move column"]);
  });

  it("renders no separator when the filter callback supplies no content", async () => {
    renderReorderableHeader(
      { filterable: true, sortable: false },
      { getFilterContent: () => null }
    );

    const menu = await openColumnMenu();

    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Move column"]);
    expect(within(menu).queryByRole("separator")).toBeNull();
  });

  it("renders the separator when a Group item precedes Move column", async () => {
    renderReorderableHeader(
      { groupable: true, sortable: false },
      { onGroup: vi.fn() }
    );

    const menu = await openColumnMenu();

    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Group", "Move column"]);
  });

  it("renders no separator when Group is a capability the host did not wire", async () => {
    renderReorderableHeader({ groupable: true, sortable: false }, {});

    const menu = await openColumnMenu();

    expect(within(menu).queryByRole("separator")).toBeNull();
  });
});

describe("TableGridHeaderV2 draggable label cursor (ISS-11837)", () => {
  it("shows the grab cursor, not the pointer, on a reorder-only label", () => {
    renderReorderableHeader({ sortable: false });

    const label = screen.getByText(COLUMN_LABEL);

    expect(label).toHaveAttribute("data-slot", "tooltip-trigger");
    expect(label).toHaveClass("cursor-grab", "active:cursor-grabbing");
    expect(label).not.toHaveClass("cursor-pointer");
  });

  it("keeps the grab cursor when the column declares its own tooltip", () => {
    renderReorderableHeader({ sortable: true, tooltip: "Help text" });

    const label = screen.getByText(COLUMN_LABEL);

    expect(label).toHaveClass("cursor-grab");
    expect(label).not.toHaveClass("cursor-pointer");
  });

  it("keeps the pointer cursor on a tooltip label that cannot be dragged", () => {
    render(
      <TableGridHeaderV2
        actions={{}}
        columns={[
          {
            id: COLUMN_ID,
            label: COLUMN_LABEL,
            sortable: true,
            tooltip: "Help text",
          },
        ]}
        gridTemplateColumns="200px 160px"
        onSort={noop}
        sortBy={null}
        sortDir="asc"
      />
    );

    const label = screen.getByText(COLUMN_LABEL);

    expect(label).toHaveClass("cursor-pointer");
    expect(label).not.toHaveClass("cursor-grab");
  });
});

describe("TableGridHeaderV2 lead column menu (ISS-11931)", () => {
  it("keeps the Sort items in the lead column's menu", async () => {
    render(
      <TableGridHeaderV2
        actions={{}}
        columns={[]}
        gridTemplateColumns="200px"
        insideAriaTable
        leadingLabel="Item"
        leadingSortKey="name"
        onSort={noop}
        sortBy={null}
        sortDir="asc"
      />
    );

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Item column options" }),
      { button: 0, ctrlKey: false }
    );
    const menu = await screen.findByRole("menu");

    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Sort ascending", "Sort descending"]);
  });
});

describe("TableGridHeaderV2 Filter submenu open state (ISS-13707)", () => {
  it("tells the host when a column's Filter submenu opens and when the column menu closes", async () => {
    const onFilterOpenChange = vi.fn();
    render(
      <TableGridHeaderV2
        actions={{
          getFilterContent: () => <span>Only mine</span>,
          onFilterOpenChange,
        }}
        columns={[{ id: "owner", label: "Owner", filterable: true }]}
        gridTemplateColumns="200px 160px"
        onSort={noop}
        sortBy={null}
        sortDir="asc"
      />
    );
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Owner column options" }),
      { button: 0, ctrlKey: false }
    );
    const filterItem = await screen.findByRole("menuitem", { name: "Filter" });
    expect(onFilterOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(filterItem, { key: "ArrowRight" });
    await screen.findByText("Only mine");
    expect(onFilterOpenChange).toHaveBeenLastCalledWith("owner", true);
    fireEvent.keyDown(screen.getByText("Only mine"), { key: "Escape" });
    await waitFor(() =>
      expect(onFilterOpenChange).toHaveBeenLastCalledWith("owner", false)
    );
  });

  it("reports the Filter submenu closed when the header unmounts while it is open, so the host's flag returns to false", async () => {
    const hostFilterOpen = { current: false };
    const onFilterOpenChange = vi.fn((_columnId: string, open: boolean) => {
      hostFilterOpen.current = open;
    });
    const { unmount } = render(
      <TableGridHeaderV2
        actions={{
          getFilterContent: () => <span>Only mine</span>,
          onFilterOpenChange,
        }}
        columns={[{ id: "owner", label: "Owner", filterable: true }]}
        gridTemplateColumns="200px 160px"
        onSort={noop}
        sortBy={null}
        sortDir="asc"
      />
    );
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Owner column options" }),
      { button: 0, ctrlKey: false }
    );
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Filter" }), {
      key: "ArrowRight",
    });
    await screen.findByText("Only mine");
    expect(hostFilterOpen.current).toBe(true);
    unmount();
    expect(onFilterOpenChange).toHaveBeenLastCalledWith("owner", false);
    expect(hostFilterOpen.current).toBe(false);
  });
});
