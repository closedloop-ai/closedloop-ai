import { DocumentType } from "@repo/api/src/types/document";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DocumentRowItem } from "../document-row";
import type { DocumentRowMenuActions } from "../document-row-actions";
import { useDocumentsContextRowMenu } from "../use-documents-context-row-menu";

/** The rows of one documents table, each a button carrying its row menu. */
function Rows({
  bulkDelete,
  items,
  selected = [],
}: Readonly<{
  bulkDelete?: () => void;
  items: readonly DocumentRowItem[];
  selected?: readonly string[];
}>) {
  const renderMenu = useDocumentsContextRowMenu({
    bulkDelete,
    controls: CONTROLS,
    paintedItems: items,
    rowActions: () => ROW_ACTIONS,
    selectedIds: new Set(selected),
  });
  const menu = useRowContextMenu(renderMenu);
  return (
    <>
      {items.map((item) => (
        <button key={item.data.id} type="button" {...menu.rowProps(item)}>
          {item.kind === "project" ? item.data.name : item.data.id}
        </button>
      ))}
      {menu.menu}
    </>
  );
}

const CONTROLS = { clear: vi.fn(), retain: vi.fn() };
const ROW_ACTIONS: DocumentRowMenuActions = {
  onDelete: vi.fn(),
  onMove: vi.fn(),
  showRankActions: false,
};

const TEAMED_PROJECT: DocumentRowItem = {
  kind: "project",
  data: makeProject({ id: "teamed", name: "Teamed project" }),
};
const TEAMLESS_PROJECT: DocumentRowItem = {
  kind: "project",
  data: makeProject({ id: "teamless", name: "Teamless project", teams: [] }),
};
const SECOND_TEAMLESS_PROJECT: DocumentRowItem = {
  kind: "project",
  data: makeProject({ id: "teamless-2", name: "Other project", teams: [] }),
};
/** A Template has no detail route, so its row has no link items. */
const TEMPLATE_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "template", type: DocumentType.Template }),
};
const ISSUE_ROW: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({
    id: "issue",
    slug: "ISS-1",
    type: DocumentType.Feature,
  }),
};

function rightClick(name: string): boolean {
  return fireEvent.contextMenu(screen.getByRole("button", { name }));
}

async function closeMenu() {
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

describe("ISS-14491 documents row menu: an empty group adds no separator and opens no menu", () => {
  it("a project row with no team keeps the browser menu instead of an empty one", async () => {
    render(<Rows items={[TEAMED_PROJECT, TEAMLESS_PROJECT]} />);
    expect(rightClick("Teamed project")).toBe(false);
    expect(
      screen.getByRole("menuitem", { name: "Open detail" })
    ).toBeInTheDocument();
    await closeMenu();

    expect(rightClick("Teamless project")).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a row with no link puts one separator between Move to Project and Delete", () => {
    render(<Rows items={[TEMPLATE_ROW]} />);
    expect(rightClick("template")).toBe(false);
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Move to Project", "Delete"]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(1);
  });

  it("a selection with no link offers Delete alone, with no separator", () => {
    render(
      <Rows
        bulkDelete={vi.fn()}
        items={[TEAMLESS_PROJECT, SECOND_TEAMLESS_PROJECT]}
        selected={["teamless", "teamless-2"]}
      />
    );
    expect(rightClick("Teamless project")).toBe(false);
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Delete"]);
    expect(within(menu).queryAllByRole("separator")).toHaveLength(0);
  });

  it("a mixed selection offers Copy links and Delete split by one separator", () => {
    render(
      <Rows
        bulkDelete={vi.fn()}
        items={[TEAMLESS_PROJECT, ISSUE_ROW]}
        selected={["teamless", "issue"]}
      />
    );
    expect(rightClick("issue")).toBe(false);
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Copy links", "Delete"]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(1);
  });
});

describe("ISS-14491 documents row menu: an unlinked selection without Delete", () => {
  it("keeps the browser menu once a linked row proves the menu mounts", async () => {
    render(
      <Rows
        items={[TEAMED_PROJECT, TEAMLESS_PROJECT, SECOND_TEAMLESS_PROJECT]}
        selected={["teamless", "teamless-2"]}
      />
    );
    expect(rightClick("Teamed project")).toBe(false);
    expect(
      screen.getByRole("menuitem", { name: "Open detail" })
    ).toBeInTheDocument();
    await closeMenu();

    expect(rightClick("Teamless project")).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
