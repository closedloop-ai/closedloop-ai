import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createWrapper } from "@repo/app/shared/test-utils";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDocumentListRowActions } from "../artifact-list-row-actions";

const { copy, updateStatuses } = vi.hoisted(() => ({
  copy: vi.fn<(text: string) => Promise<boolean>>(),
  updateStatuses: vi.fn(),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({
    isPending: false,
    mutateAsync: updateStatuses,
  }),
}));

vi.mock("@repo/design-system/hooks/use-copy-to-clipboard", () => ({
  useCopyToClipboard: () => [null, copy],
}));

function Row({
  document,
  onRequestSubIssue,
  onUpdateStatus,
}: Readonly<{
  document: DocumentWithProject;
  onRequestSubIssue?: (issue: DocumentWithProject) => void;
  onUpdateStatus?: (
    id: string,
    status: DocumentWithProject["status"],
    surface: ArtifactStatusEditSurface
  ) => void;
}>) {
  const actions = useDocumentListRowActions({
    actions: { href: () => undefined, open: vi.fn() },
    documentMap: new Map([[document.id, document]]),
    props: {
      editHandlers: { onUpdateStatus },
      onRequestSubIssue,
    },
    selection: { clear: vi.fn(), retain: vi.fn(), rows: [] },
  });
  const menu = useRowContextMenu(actions.host.renderRowContextMenu);
  const row = { ...BASE_ROW, id: document.id, title: document.title };
  return (
    <>
      <div data-testid="row" {...menu.rowProps(row)}>
        {document.title}
      </div>
      {menu.menu}
    </>
  );
}

const [BASE_ROW] = genericArtifacts;
if (!BASE_ROW) {
  throw new Error("Missing a generic artifact fixture");
}

function openRow() {
  fireEvent.contextMenu(screen.getByTestId("row"));
}

describe("ISS-14491 artifact list row menu: Mark complete and Add sub-issue", () => {
  it("AC-3 offers Mark complete on an issue that is not done and writes Done", () => {
    const onUpdateStatus = vi.fn();
    const issue = makeArtifact({
      id: "iss-1",
      status: IssueStatus.Todo,
      type: DocumentType.Feature,
    });
    render(<Row document={issue} onUpdateStatus={onUpdateStatus} />, {
      wrapper: createWrapper(),
    });
    openRow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark complete" }));
    expect(onUpdateStatus).toHaveBeenCalledWith(
      "iss-1",
      IssueStatus.Done,
      ArtifactStatusEditSurface.RowAction
    );
  });

  it("AC-3 hides Mark complete on an issue already done (Q-003)", () => {
    const issue = makeArtifact({
      id: "iss-2",
      status: IssueStatus.Done,
      type: DocumentType.Feature,
    });
    render(<Row document={issue} onUpdateStatus={vi.fn()} />, {
      wrapper: createWrapper(),
    });
    openRow();
    expect(
      screen.getByRole("menuitem", { name: "Delete" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Mark complete" })
    ).toBeNull();
  });

  it("AC-3 never offers Mark complete or Add sub-issue on a document row (Q-002)", () => {
    const prd = makeArtifact({
      id: "prd-1",
      status: DocumentStatus.Draft,
      type: DocumentType.Prd,
    });
    render(
      <Row
        document={prd}
        onRequestSubIssue={vi.fn()}
        onUpdateStatus={vi.fn()}
      />,
      { wrapper: createWrapper() }
    );
    openRow();
    expect(
      screen.getByRole("menuitem", { name: "Move to Project" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Mark complete" })
    ).toBeNull();
    expect(
      screen.queryByRole("menuitem", { name: "Add sub-issue" })
    ).toBeNull();
  });

  it("AC-3 opens the composer for a sub-issue of the right-clicked issue", () => {
    const onRequestSubIssue = vi.fn();
    const issue = makeArtifact({
      id: "iss-3",
      status: IssueStatus.Backlog,
      type: DocumentType.Feature,
    });
    render(<Row document={issue} onRequestSubIssue={onRequestSubIssue} />, {
      wrapper: createWrapper(),
    });
    openRow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Add sub-issue" }));
    expect(onRequestSubIssue).toHaveBeenCalledWith(issue);
  });
});

function RowsWithSelection() {
  const [selectedIds, setSelectedIds] = useState(() => new Set(["one", "two"]));
  const actions = useDocumentListRowActions({
    actions: {
      href: (row) => `https://example.test/issues/${row.id}`,
      open: vi.fn(),
    },
    documentMap: new Map(ISSUES.map((issue) => [issue.id, issue])),
    props: { editHandlers: { onUpdateStatus: vi.fn() } },
    selection: {
      clear: () => setSelectedIds(new Set()),
      retain: (ids) => setSelectedIds(new Set(ids)),
      rows: MENU_ROWS.filter((row) => selectedIds.has(row.id)),
    },
  });
  const menu = useRowContextMenu(actions.host.renderRowContextMenu);
  return (
    <>
      {MENU_ROWS.map((row) => (
        <button key={row.id} type="button" {...menu.rowProps(row)}>
          {row.title}
        </button>
      ))}
      <output aria-label="Selected rows">{[...selectedIds].join(",")}</output>
      {menu.menu}
      {actions.dialogs}
    </>
  );
}

const ISSUES = ["one", "two", "three"].map((id) =>
  makeArtifact({
    id,
    status: IssueStatus.Todo,
    title: `Issue ${id}`,
    type: DocumentType.Feature,
  })
);
const MENU_ROWS = ISSUES.map(({ id, title }) => ({ ...BASE_ROW, id, title }));

describe("ISS-14491 selected Issue rows", () => {
  it("copies both selected links through the keyboard menu", async () => {
    copy.mockClear();
    copy.mockResolvedValue(true);
    render(<RowsWithSelection />, { wrapper: createWrapper() });
    fireEvent.keyDown(screen.getByRole("button", { name: "Issue one" }), {
      key: "F10",
      shiftKey: true,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy links" }));
    await waitFor(() =>
      expect(copy).toHaveBeenCalledExactlyOnceWith(
        "https://example.test/issues/one\nhttps://example.test/issues/two"
      )
    );
    expect(screen.getByLabelText("Selected rows")).toHaveTextContent("one,two");
  });

  it("right-clicking outside the selection clears it and shows the single row's actions", () => {
    render(<RowsWithSelection />, { wrapper: createWrapper() });
    fireEvent.contextMenu(screen.getByRole("button", { name: "Issue three" }));
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Copy links" })).toBeNull();
    expect(screen.getByLabelText("Selected rows")).toBeEmptyDOMElement();
  });

  it("writes Done for the whole selected group and clears the completed selection", async () => {
    updateStatuses.mockClear();
    updateStatuses.mockResolvedValue({
      results: ["one", "two"].map(batchItemApplied),
    });
    render(<RowsWithSelection />, { wrapper: createWrapper() });
    fireEvent.contextMenu(screen.getByRole("button", { name: "Issue one" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark complete" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Selected rows")).toBeEmptyDOMElement()
    );
    expect(updateStatuses).toHaveBeenCalledExactlyOnceWith({
      documentIds: ["one", "two"],
      status: IssueStatus.Done,
      surface: ArtifactStatusEditSurface.Bulk,
    });
  });
});
