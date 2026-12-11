import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  type DocumentRowMenuActions,
  documentRowMenuContent,
} from "@repo/app/documents/components/table/document-row-actions";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

// FEA-4242's regression was a row menu that never opened. ISS-14491 moved the
// same menu from the row's "..." button to a right-click on the row ("Drop
// it", Marisol Ashgrove, 2026-11-19). These tests drive the REAL path: a row with
// the production menu content, a real right-click, and a production action.

// Radix menus drive focus through APIs jsdom lacks; shim them so the real
// interaction works (we never force `open`).
beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {
      // no-op
    };
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {
      // no-op
    };
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {
      // no-op
    };
  }
});

function docItem(
  type: DocumentType = DocumentType.Prd,
  status?: IssueStatus
): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({ id: "doc-1", type, ...(status ? { status } : {}) }),
  };
}

function Row({
  actions,
  item,
}: Readonly<{ actions: DocumentRowMenuActions; item: DocumentRowItem }>) {
  const menu = useRowContextMenu(() => documentRowMenuContent(item, actions));
  return (
    <>
      <div data-testid="row" {...menu.rowProps(item)}>
        {item.data.id}
      </div>
      {menu.menu}
    </>
  );
}

function renderRow(
  overrides: Partial<DocumentRowMenuActions> = {},
  item: DocumentRowItem = docItem()
) {
  const handlers = {
    onMoveToTop: vi.fn(),
    onMoveToBottom: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
  };
  render(
    <Row
      actions={{
        links: {},
        showRankActions: false,
        ...handlers,
        ...overrides,
      }}
      item={item}
    />
  );
  return handlers;
}

async function openMenu() {
  const user = userEvent.setup();
  await user.pointer({
    keys: "[MouseRight]",
    target: screen.getByTestId("row"),
  });
  return user;
}

describe("Document row context menu (FEA-4242, ISS-14491)", () => {
  it("stays closed until the row is right-clicked", () => {
    renderRow();

    expect(screen.getByTestId("row")).toBeInTheDocument();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Move to Project" })
    ).not.toBeInTheDocument();
  });

  it("opens the menu with the production actions on a right-click", async () => {
    renderRow();
    await openMenu();

    expect(
      await screen.findByRole("menuitem", { name: "Move to Project" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Delete" })
    ).toBeInTheDocument();
  });

  it("fires the Delete action from the opened menu", async () => {
    const handlers = renderRow();
    const user = await openMenu();
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
  });

  it("offers Move to top / bottom only on the stack-rank surface", async () => {
    const handlers = renderRow({ showRankActions: true });
    const user = await openMenu();
    await user.click(
      await screen.findByRole("menuitem", { name: "Move to top" })
    );

    await waitFor(() => expect(handlers.onMoveToTop).toHaveBeenCalledTimes(1));
  });

  it("leaves Move to top / bottom off a row that cannot be ranked", async () => {
    renderRow({ showRankActions: false });
    await openMenu();

    await screen.findByRole("menuitem", { name: "Move to Project" });
    expect(
      screen.queryByRole("menuitem", { name: "Move to top" })
    ).not.toBeInTheDocument();
  });

  it("ISS-14491 AC-3 lists the groups in order with Delete last", async () => {
    renderRow({
      links: { href: "/documents/doc-1", onOpenDetail: vi.fn() },
      onAddSubIssue: vi.fn(),
      onMarkComplete: vi.fn(),
      showRankActions: true,
    });
    await openMenu();

    await screen.findByRole("menu");
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual([
      "Mark complete",
      "Add sub-issue",
      "Open detail",
      "Open in new tab",
      "Copy link",
      "Move to top",
      "Move to bottom",
      "Move to Project",
      "Delete",
    ]);
    expect(screen.getAllByRole("separator")).toHaveLength(3);
  });

  it("ISS-14491 AC-3 runs Mark complete and Add sub-issue from their items", async () => {
    const onMarkComplete = vi.fn();
    const onAddSubIssue = vi.fn();
    renderRow(
      { onAddSubIssue, onMarkComplete },
      docItem(DocumentType.Feature, IssueStatus.Todo)
    );
    const user = await openMenu();
    await user.click(
      await screen.findByRole("menuitem", { name: "Mark complete" })
    );
    expect(onMarkComplete).toHaveBeenCalledTimes(1);

    const reopened = await openMenu();
    await reopened.click(
      await screen.findByRole("menuitem", { name: "Add sub-issue" })
    );
    expect(onAddSubIssue).toHaveBeenCalledTimes(1);
  });

  it("ISS-14491 keeps the browser's menu on a row that offers nothing", async () => {
    const session: DocumentRowItem = {
      kind: "session",
      data: makeRawArtifact(ArtifactType.Session),
    };
    renderRow({ links: {} }, session);
    await openMenu();

    expect(screen.queryByRole("menu")).toBeNull();
  });
});
