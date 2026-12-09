// @vitest-environment jsdom

import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { useArtifactListActions } from "@repo/app/artifacts/components/artifact-list-actions";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import {
  BULK_STATUS_ACTION_LABEL,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
  bulkGroupPairLabel,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  PRIORITY_COLUMN_LABEL,
  PRIORITY_LABELS,
} from "@repo/app/shared/lib/priority-constants";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  updateAsync: vi.fn(
    (_input: { id: string }): Promise<void> => Promise.resolve()
  ),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({
    mutate: vi.fn(),
    mutateAsync: captured.updateAsync,
  }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/org${path}`,
}));

const HANDLERS: RowEditHandlers = {
  onUpdateAssignee: vi.fn(),
  onUpdatePriority: vi.fn(),
  onUpdateStatus: vi.fn(),
  teamMembers: [{ id: "u1", name: "Ada" }],
};

type Actions = ReturnType<typeof useArtifactListActions>;

function mount(documents: DocumentWithProject[], selected: string[]) {
  const seen: { actions: Actions | undefined } = { actions: undefined };
  const byId = new Map(documents.map((document) => [document.id, document]));
  function Harness() {
    const actions = useArtifactListActions(
      byId,
      { editHandlers: HANDLERS },
      () => new Set(selected)
    );
    seen.actions = actions;
    return <>{actions.mixedDropDialog}</>;
  }
  render(<Harness />);
  return () => {
    if (!seen.actions) {
      throw new Error("Expected the list actions");
    }
    return seen.actions;
  };
}

function bulkRow(document: DocumentWithProject) {
  return {
    id: document.id,
    kind:
      document.type === DocumentType.Feature
        ? ArtifactBulkKind.Issue
        : ArtifactBulkKind.Document,
    label: document.title,
  };
}

function statusCopy(
  applicable: DocumentWithProject[],
  inapplicable: DocumentWithProject[],
  actionLabel = BULK_STATUS_ACTION_LABEL
) {
  return approvedMixedBulkActionCopy({
    actionLabel,
    applicableRows: applicable.map(bulkRow),
    execute: () => Promise.resolve(true),
    inapplicableRows: inapplicable.map(bulkRow),
    selectedRows: [...applicable, ...inapplicable].map(bulkRow),
  });
}

const STATUS_THEN_PRIORITY_ACTION = bulkGroupPairLabel(
  BULK_STATUS_ACTION_LABEL,
  PRIORITY_COLUMN_LABEL
);

beforeEach(() => {
  captured.updateAsync.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  {
    page: "Issues",
    type: DocumentType.Feature,
    openStatus: IssueStatus.Backlog,
    targetStatus: IssueStatus.Done,
  },
  {
    page: "Documents",
    type: DocumentType.Prd,
    openStatus: DocumentStatus.Draft,
    targetStatus: DocumentStatus.InReview,
  },
])(
  "a status band drop of a mixed selection on $page",
  ({ type, openStatus, targetStatus }) => {
    const first = createMockDocument({
      id: "first",
      status: openStatus,
      title: "First row",
      type,
    });
    const second = createMockDocument({
      id: "second",
      status: openStatus,
      title: "Second row",
      type,
    });
    const refused = createMockDocument({
      id: "refused",
      status: "NOT_A_STATUS" as DocumentWithProject["status"],
      title: "Refused row",
      type,
    });
    const targetFacet = documentStatusFacet(type, targetStatus);
    const root = targetFacet.normalized.root;

    it("lets the dragged row start the drop, and still refuses a dragged row the band cannot take", () => {
      const actions = mount([first, refused], [first.id, refused.id])();
      const artifact = (id: string) => ({ id }) as never;
      expect(actions.canGroupDrop(artifact(first.id), "status", root)).toBe(
        true
      );
      expect(actions.canGroupDrop(artifact(refused.id), "status", root)).toBe(
        false
      );
    });

    it("opens the dialog naming Change Status and the refused row, writing nothing yet", () => {
      const actions = mount(
        [first, second, refused],
        [first.id, second.id, refused.id]
      );
      act(() => actions().groupDrop(first.id, "status", root));
      const copy = statusCopy([first, second], [refused]);
      expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
      const items = screen.getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent(
        copy.formatInapplicableRow(bulkRow(refused))
      );
      expect(captured.updateAsync).not.toHaveBeenCalled();
    });

    it("writes only the rows that can take it on confirm and reports them with the status label", async () => {
      const success = vi.spyOn(toast, "success").mockReturnValue("ok");
      const actions = mount(
        [first, second, refused],
        [first.id, second.id, refused.id]
      );
      act(() => actions().groupDrop(first.id, "status", root));
      fireEvent.click(
        screen.getByRole("button", {
          name: statusCopy([first, second], [refused]).proceedLabel,
        })
      );
      await waitFor(() =>
        expect(success).toHaveBeenCalledExactlyOnceWith(
          bulkFieldUpdatedMessage(2, artifactStatusLabel(targetFacet))
        )
      );
      expect(captured.updateAsync.mock.calls.map(([input]) => input)).toEqual([
        expect.objectContaining({ id: first.id, status: targetStatus }),
        expect.objectContaining({ id: second.id, status: targetStatus }),
      ]);
    });

    it("writes nothing when the dialog is dismissed", () => {
      const actions = mount([first, refused], [first.id, refused.id]);
      act(() => actions().groupDrop(first.id, "status", root));
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(captured.updateAsync).not.toHaveBeenCalled();
    });

    it("shows no dialog when every moved row can take the status", () => {
      const actions = mount([first, second], [first.id, second.id]);
      act(() => actions().groupDrop(first.id, "status", root));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(captured.updateAsync).toHaveBeenCalledTimes(2);
    });

    it("lets the dragged row start a two-field drop of a mixed selection", () => {
      const actions = mount([first, refused], [first.id, refused.id]);
      expect(
        actions().canGroupDrop(
          { id: first.id } as never,
          "status",
          root,
          "priority",
          Priority.High
        )
      ).toBe(true);
    });

    it("confirms a two-field drop of a mixed selection, writes both fields on the rows that can, and names both values", async () => {
      const success = vi.spyOn(toast, "success").mockReturnValue("ok");
      const actions = mount(
        [first, second, refused],
        [first.id, second.id, refused.id]
      );
      act(() =>
        actions().groupDrop(first.id, "status", root, "priority", Priority.High)
      );
      const copy = statusCopy(
        [first, second],
        [refused],
        STATUS_THEN_PRIORITY_ACTION
      );
      expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: copy.proceedLabel }));
      await waitFor(() =>
        expect(success).toHaveBeenCalledExactlyOnceWith(
          bulkFieldUpdatedMessage(
            2,
            bulkGroupPairLabel(
              artifactStatusLabel(targetFacet),
              PRIORITY_LABELS[Priority.High]
            )
          )
        )
      );
      expect(captured.updateAsync.mock.calls.map(([input]) => input)).toEqual([
        expect.objectContaining({
          id: first.id,
          priority: Priority.High,
          status: targetStatus,
        }),
        expect.objectContaining({
          id: second.id,
          priority: Priority.High,
          status: targetStatus,
        }),
      ]);
    });

    it("reports a two-field drop that lands on some rows with the partial sentence", async () => {
      const warning = vi.spyOn(toast, "warning").mockReturnValue("ok");
      captured.updateAsync
        .mockImplementationOnce(() => Promise.resolve())
        .mockImplementationOnce(() => Promise.reject(new Error("refused")));
      const actions = mount(
        [first, second, refused],
        [first.id, second.id, refused.id]
      );
      act(() =>
        actions().groupDrop(first.id, "status", root, "priority", Priority.High)
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: statusCopy(
            [first, second],
            [refused],
            STATUS_THEN_PRIORITY_ACTION
          ).proceedLabel,
        })
      );
      await waitFor(() =>
        expect(warning).toHaveBeenCalledExactlyOnceWith(
          bulkFieldPartialMessage(
            1,
            1,
            bulkGroupPairLabel(
              artifactStatusLabel(targetFacet),
              PRIORITY_LABELS[Priority.High]
            )
          )
        )
      );
    });
  }
);
