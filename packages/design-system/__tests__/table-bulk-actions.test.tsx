import { TableBulkActionBar } from "@closedloop-ai/design-system/components/ui/table-bulk-action-bar";
import {
  TableBulkActionChrome,
  type TableBulkActionDescriptor,
  type TableBulkActionOption,
  TableBulkActions,
  TableBulkActionUndo,
  type TableBulkPickerDescriptor,
  type TableBulkSelectionControls,
} from "@closedloop-ai/design-system/components/ui/table-bulk-actions";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StarIcon, TagIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

const ROW_IDS = ["row-1", "row-2", "row-3"];
const TAG_NAME = /^Tag$/;
const TAG_AS_REVIEWED_NAME = /^Tag as reviewed$/;
const CREATE_ROW_NAME = /^Create “Brand new”$/;
const LABELED = { chrome: TableBulkActionChrome.Labeled };
const LABELED_CHROME = /labeled chrome/;
const RAIL_CHROME = /rail chrome/;

function renderRail(
  actions: readonly TableBulkActionDescriptor[],
  overrides: {
    chrome?: TableBulkActionChrome;
    rowIds?: readonly string[];
    selection?: Partial<TableBulkSelectionControls>;
  } = {}
) {
  const selection: TableBulkSelectionControls = {
    clear: overrides.selection?.clear ?? vi.fn(),
    retain: overrides.selection?.retain ?? vi.fn(),
  };
  render(
    <TableBulkActionBar
      actionLabel="3 rows selected"
      actions={
        <TableBulkActions
          actions={actions}
          chrome={overrides.chrome}
          rowIds={overrides.rowIds ?? ROW_IDS}
          selection={selection}
        />
      }
    />
  );
  return {
    selection,
    toolbar: screen.getByRole("toolbar", { name: "3 rows selected" }),
  };
}

function favoriteAction(
  onSelect: (
    rowIds: readonly string[],
    selection: TableBulkSelectionControls
  ) => void
): TableBulkActionDescriptor {
  return {
    icon: <StarIcon />,
    id: "favorite",
    kind: "command",
    undo: TableBulkActionUndo.NotImplemented,
    label: "Favorite rows",
    onSelect,
  };
}

describe("TableBulkActions — the extension point", () => {
  it("invalidates captured controls on unmount even when the host supplies a generation", () => {
    let ownerGeneration = 0;
    const selection = {
      clear: vi.fn(),
      retain: vi.fn(),
      getGeneration: () => ownerGeneration,
    };
    const onSelect = vi.fn<Parameters<typeof favoriteAction>[0]>();
    const { unmount } = render(
      <TableBulkActions
        actions={[favoriteAction(onSelect)]}
        rowIds={ROW_IDS}
        selection={selection}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Favorite rows" }));
    const captured: TableBulkSelectionControls = onSelect.mock.calls[0][1];
    expect(captured.getGeneration).toBeDefined();
    const submitted = captured.getGeneration?.();
    ownerGeneration += 1;
    expect(captured.getGeneration?.()).not.toBe(submitted);
    const ownerChanged = captured.getGeneration?.();
    unmount();
    expect(captured.getGeneration?.()).not.toBe(ownerChanged);
  });

  it("keeps reordered identities current but invalidates a replaced selection without a host generation", () => {
    const selection = { clear: vi.fn(), retain: vi.fn() };
    const onSelect = vi.fn<Parameters<typeof favoriteAction>[0]>();
    const actions = [favoriteAction(onSelect)];
    const { rerender } = render(
      <TableBulkActions
        actions={actions}
        rowIds={ROW_IDS}
        selection={selection}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Favorite rows" }));
    const captured: TableBulkSelectionControls = onSelect.mock.calls[0][1];
    expect(captured.getGeneration).toBeDefined();
    const submitted = captured.getGeneration?.();
    rerender(
      <TableBulkActions
        actions={actions}
        rowIds={[...ROW_IDS].reverse()}
        selection={selection}
      />
    );
    expect(captured.getGeneration?.()).toBe(submitted);
    rerender(
      <TableBulkActions
        actions={actions}
        rowIds={["row-4"]}
        selection={selection}
      />
    );
    expect(captured.getGeneration?.()).not.toBe(submitted);
  });

  it("invalidates another pending operation when the first action retains its failed rows", () => {
    const selection = { clear: vi.fn(), retain: vi.fn() };
    const onSelect = vi.fn<Parameters<typeof favoriteAction>[0]>();
    const actions = [favoriteAction(onSelect)];
    const { rerender } = render(
      <TableBulkActions
        actions={actions}
        rowIds={ROW_IDS}
        selection={selection}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Favorite rows" }));
    const captured = onSelect.mock.calls[0][1];
    const competingGeneration = captured.getGeneration?.();
    const remaining = ROW_IDS.slice(1);
    captured.retain(remaining);
    expect(selection.retain).toHaveBeenCalledWith(remaining);
    const retainedGeneration = captured.getGeneration?.();
    expect(retainedGeneration).not.toBe(competingGeneration);
    rerender(
      <TableBulkActions
        actions={actions}
        rowIds={remaining}
        selection={selection}
      />
    );
    expect(captured.getGeneration?.()).toBe(retainedGeneration);
    rerender(
      <TableBulkActions
        actions={actions}
        rowIds={["row-4"]}
        selection={selection}
      />
    );
    expect(captured.getGeneration?.()).not.toBe(retainedGeneration);
  });

  it("renders one control per descriptor, so a new action is one more entry", () => {
    const { toolbar } = renderRail([
      favoriteAction(() => undefined),
      {
        icon: <TagIcon />,
        id: "archive",
        kind: "command",
        undo: TableBulkActionUndo.NotImplemented,
        label: "Archive rows",
        onSelect: () => undefined,
      },
    ]);

    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["Favorite rows", "Archive rows"]);
  });

  it("keeps two actions whose names share a prefix separately reachable", () => {
    const { toolbar } = renderRail([
      {
        icon: <TagIcon />,
        id: "tag",
        kind: "command",
        undo: TableBulkActionUndo.NotImplemented,
        label: "Tag",
        onSelect: () => undefined,
      },
      {
        icon: <TagIcon />,
        id: "tag-reviewed",
        kind: "command",
        undo: TableBulkActionUndo.NotImplemented,
        label: "Tag as reviewed",
        onSelect: () => undefined,
      },
    ]);

    expect(
      within(toolbar).getByRole("button", { name: TAG_NAME })
    ).toHaveAttribute("aria-label", "Tag");
    expect(
      within(toolbar).getByRole("button", { name: TAG_AS_REVIEWED_NAME })
    ).toHaveAttribute("aria-label", "Tag as reviewed");
  });

  it("leaves an action the host cannot offer ABSENT rather than dead", () => {
    const { toolbar } = renderRail([favoriteAction(() => undefined)]);
    expect(
      within(toolbar).getByRole("button", { name: "Favorite rows" })
    ).toBeEnabled();
    expect(
      within(toolbar).queryByRole("button", { name: "Archive rows" })
    ).toBe(null);
  });

  it("disables only an action whose OWN mutation is in flight", () => {
    const { toolbar } = renderRail([
      { ...favoriteAction(() => undefined), isPending: true },
      {
        icon: <TagIcon />,
        id: "archive",
        kind: "command",
        undo: TableBulkActionUndo.NotImplemented,
        label: "Archive rows",
        onSelect: () => undefined,
      },
    ]);

    expect(
      within(toolbar).getByRole("button", { name: "Favorite rows" })
    ).toBeDisabled();
    expect(
      within(toolbar).getByRole("button", { name: "Archive rows" })
    ).toBeEnabled();
  });

  it("hands a handler the SELECTED row ids and nothing it derived itself", () => {
    const onSelect = vi.fn();
    const { toolbar } = renderRail([favoriteAction(onSelect)], {
      rowIds: ["parent-1"],
    });

    fireEvent.click(
      within(toolbar).getByRole("button", { name: "Favorite rows" })
    );

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toEqual(["parent-1"]);
  });

  it("lets an action clear or narrow the selection it acted on", () => {
    const clear = vi.fn();
    const retain = vi.fn();
    const { toolbar } = renderRail(
      [
        favoriteAction((_rowIds, selection) => selection.clear()),
        {
          icon: <TagIcon />,
          id: "archive",
          kind: "command",
          undo: TableBulkActionUndo.NotImplemented,
          label: "Archive rows",
          onSelect: (_rowIds, selection) => selection.retain(["row-3"]),
        },
      ],
      { selection: { clear, retain } }
    );

    fireEvent.click(
      within(toolbar).getByRole("button", { name: "Favorite rows" })
    );
    expect(clear).toHaveBeenCalledTimes(1);
    expect(retain).not.toHaveBeenCalled();

    fireEvent.click(
      within(toolbar).getByRole("button", { name: "Archive rows" })
    );
    expect(retain).toHaveBeenCalledWith(["row-3"]);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});

describe("TableBulkActions — the picker kind", () => {
  const pickerAction = (
    onSelect: (
      rowIds: readonly string[],
      option: TableBulkActionOption,
      selection: TableBulkSelectionControls
    ) => Promise<boolean> | boolean
  ): TableBulkPickerDescriptor => ({
    emptyLabel: "No matches",
    icon: <TagIcon />,
    id: "tags",
    kind: "picker",
    undo: TableBulkActionUndo.NotImplemented,
    label: "Add tag",
    onSelect,
    options: [
      { id: "prototype", label: "Prototype" },
      { id: "sessions", label: "Sessions" },
    ],
    search: { label: "Search add tag", placeholder: "Search..." },
  });

  it("applies the chosen option against the selection and closes", async () => {
    const onSelect = vi.fn(
      (
        _rowIds: readonly string[],
        _option: TableBulkActionOption,
        _selection: TableBulkSelectionControls
      ) => true
    );
    const { toolbar } = renderRail([pickerAction(onSelect)]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));
    fireEvent.click(await screen.findByRole("button", { name: "Prototype" }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toEqual(ROW_IDS);
    expect(onSelect.mock.calls[0]?.[1]).toMatchObject({ id: "prototype" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Prototype" })).toBe(null)
    );
  });

  it("stays open when the action reports it did not land", async () => {
    const onSelect = vi.fn(() => false);
    const { toolbar } = renderRail([pickerAction(onSelect)]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sessions" }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Sessions" })).toBeVisible();
  });

  it("offers a create row only when the descriptor can create AND names it", async () => {
    const { toolbar } = renderRail([
      {
        ...pickerAction(() => true),
        createOptionLabel: (query) => `Create “${query}”`,
        id: "creatable",
        onCreateOption: () => true,
      },
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));
    fireEvent.change(await screen.findByRole("textbox"), {
      target: { value: "Brand new" },
    });

    expect(
      await screen.findByRole("button", { name: CREATE_ROW_NAME })
    ).toBeVisible();
  });

  it("offers NO create row for a descriptor with no create seam", async () => {
    const { toolbar } = renderRail([pickerAction(() => true)]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));
    fireEvent.change(await screen.findByRole("textbox"), {
      target: { value: "Brand new" },
    });

    expect(screen.queryByRole("button", { name: CREATE_ROW_NAME })).toBe(null);
    expect(screen.getByText("No matches")).toBeVisible();
  });

  it("offers NO create row when nothing would name it", async () => {
    const { toolbar } = renderRail([
      {
        ...pickerAction(() => true),
        id: "unnamed",
        onCreateOption: () => true,
      },
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));
    fireEvent.change(await screen.findByRole("textbox"), {
      target: { value: "Brand new" },
    });

    expect(screen.queryByRole("button", { name: CREATE_ROW_NAME })).toBe(null);
    expect(screen.getByText("No matches")).toBeVisible();
  });

  it("names the option row from its label when the body is icon-only", async () => {
    const onSelect = vi.fn(
      (
        _rowIds: readonly string[],
        _option: TableBulkActionOption,
        _selection: TableBulkSelectionControls
      ) => true
    );
    const { toolbar } = renderRail([
      {
        ...pickerAction(onSelect),
        options: [
          { content: <TagIcon />, id: "prototype", label: "Prototype" },
          { content: <TagIcon />, id: "sessions", label: "Sessions" },
        ],
      },
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));

    fireEvent.click(await screen.findByRole("button", { name: "Sessions" }));
    expect(onSelect.mock.calls[0]?.[1]).toMatchObject({ id: "sessions" });
  });

  it("names the search field, and grows none for a descriptor without one", async () => {
    const { toolbar } = renderRail([pickerAction(() => true)]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));

    expect(
      await screen.findByRole("textbox", { name: "Search add tag" })
    ).toBeVisible();
  });

  it("grows no search field for a descriptor that carries no search", async () => {
    const { toolbar } = renderRail([
      { ...pickerAction(() => true), search: undefined },
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));

    expect(
      await screen.findByRole("button", { name: "Prototype" })
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).toBe(null);
  });

  it("says so when nothing matches instead of showing an empty list", async () => {
    const { toolbar } = renderRail([
      {
        emptyLabel: "No tags available",
        icon: <TagIcon />,
        id: "tags",
        kind: "picker",
        undo: TableBulkActionUndo.NotImplemented,
        label: "Add tag",
        onSelect: () => true,
        options: [],
      },
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Add tag" }));

    expect(await screen.findByText("No tags available")).toBeVisible();
  });
});

describe("TableBulkActions — a host whose bar is not the rail", () => {
  it("uses a descriptor's own chrome when it carries one, and the rail's otherwise", () => {
    const onSelect = vi.fn();
    const { toolbar } = renderRail(
      [
        {
          ...favoriteAction(onSelect),
          render: ({ rowIds, selection }) => (
            <button onClick={() => onSelect(rowIds, selection)} type="button">
              Favorite (host chrome)
            </button>
          ),
        },
        {
          icon: <TagIcon />,
          id: "archive",
          kind: "command",
          undo: TableBulkActionUndo.NotImplemented,
          label: "Archive rows",
          onSelect: () => undefined,
        },
      ],
      LABELED
    );

    expect(
      within(toolbar).getByRole("button", { name: "Favorite (host chrome)" })
    ).toBeVisible();
    expect(
      within(toolbar).queryByRole("button", { name: "Favorite rows" })
    ).toBe(null);
    expect(
      within(toolbar).getByRole("button", { name: "Archive rows" })
    ).toBeVisible();

    fireEvent.click(
      within(toolbar).getByRole("button", { name: "Favorite (host chrome)" })
    );
    expect(onSelect.mock.calls[0]?.[0]).toEqual(ROW_IDS);
  });

  it("renders NOTHING for a host whose own chrome renders nothing", () => {
    const { toolbar } = renderRail(
      [
        { ...favoriteAction(() => undefined), render: () => null },
        {
          icon: <TagIcon />,
          id: "archive",
          kind: "command",
          undo: TableBulkActionUndo.NotImplemented,
          label: "Archive rows",
          onSelect: () => undefined,
        },
      ],
      LABELED
    );

    expect(
      within(toolbar).queryByRole("button", { name: "Favorite rows" })
    ).toBe(null);
    expect(
      within(toolbar).getByRole("button", { name: "Archive rows" })
    ).toBeVisible();
  });
});

describe("TableBulkActions — the rail", () => {
  it("draws an action's rail control and never its labeled chrome", () => {
    const { toolbar } = renderRail([
      {
        ...favoriteAction(() => undefined),
        render: () => <button type="button">Favorite (labeled chrome)</button>,
        railRender: () => <button type="button">Favorite (rail chrome)</button>,
      },
      {
        ...favoriteAction(() => undefined),
        id: "archive",
        label: "Archive rows",
        render: () => <button type="button">Archive (labeled chrome)</button>,
      },
    ]);

    expect(
      within(toolbar).getByRole("button", { name: "Favorite (rail chrome)" })
    ).toBeVisible();
    expect(
      within(toolbar).getByRole("button", { name: "Archive rows" })
    ).toBeVisible();
    expect(within(toolbar).queryByText(LABELED_CHROME)).toBe(null);
  });

  it("draws the labeled chrome on a labeled bar when an action has both", () => {
    const { toolbar } = renderRail(
      [
        {
          ...favoriteAction(() => undefined),
          render: () => (
            <button type="button">Favorite (labeled chrome)</button>
          ),
          railRender: () => (
            <button type="button">Favorite (rail chrome)</button>
          ),
        },
      ],
      LABELED
    );

    expect(
      within(toolbar).getByRole("button", { name: "Favorite (labeled chrome)" })
    ).toBeVisible();
    expect(within(toolbar).queryByText(RAIL_CHROME)).toBe(null);
  });
});

describe("TableBulkActionUndo (ISS-10161)", () => {
  it("keeps the three states distinct, so none can quietly alias another", () => {
    const values = Object.values(TableBulkActionUndo);
    expect(new Set(values).size).toBe(values.length);
    expect(values).toHaveLength(3);
  });

  it("fails when a new state is added without a meaning for it", () => {
    const meaning: Record<TableBulkActionUndo, string> = {
      [TableBulkActionUndo.Supported]: "offers a way back",
      [TableBulkActionUndo.Unsupported]: "deliberately withheld",
      [TableBulkActionUndo.NotImplemented]: "a gap, not a decision",
    };
    expect(Object.keys(meaning)).toHaveLength(
      Object.values(TableBulkActionUndo).length
    );
  });

  it("separates a withheld undo from an unbuilt one", () => {
    expect(TableBulkActionUndo.Unsupported).not.toBe(
      TableBulkActionUndo.NotImplemented
    );
  });
});
