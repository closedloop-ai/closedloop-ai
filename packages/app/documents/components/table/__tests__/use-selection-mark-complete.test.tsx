import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import { rowContextMenuContent } from "@repo/app/shared/components/row-context-menu-items";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useTableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { useSelectionMarkComplete } from "../use-selection-mark-complete";

const OPEN_ISSUE = makeArtifact({
  id: "issue-open",
  slug: "ISS-1",
  status: IssueStatus.Todo,
  title: "Open issue",
  type: DocumentType.Feature,
});
const DONE_ISSUE = makeArtifact({
  id: "issue-done",
  slug: "ISS-2",
  status: IssueStatus.Done,
  title: "Done issue",
  type: DocumentType.Feature,
});
const PRD = makeArtifact({
  id: "prd-1",
  slug: "PRD-1",
  title: "Product doc",
  type: DocumentType.Prd,
});
const OPEN_ROW: ArtifactBulkRow = {
  id: OPEN_ISSUE.id,
  kind: ArtifactBulkKind.Issue,
  label: "Open issue",
};
const DONE_ROW: ArtifactBulkRow = {
  id: DONE_ISSUE.id,
  kind: ArtifactBulkKind.Issue,
  label: "Done issue",
};
const PRD_ROW: ArtifactBulkRow = {
  id: PRD.id,
  kind: ArtifactBulkKind.Document,
  label: "Product doc",
};
const SKIPPED_ONE_OF_TWO =
  "Mark complete isn't available for 1 of 2 selected artifacts";
const CONTINUE_WITH_ONE = "Continue with the other 1?";
const PROCEED_ONE = "Mark complete for 1";

const statusBodySchema = z.object({
  documentIds: z.array(z.string()),
  status: z.string(),
});

let requests: z.infer<typeof statusBodySchema>[] = [];
const clear = vi.fn();
const retain = vi.fn();

beforeEach(() => {
  requests = [];
  clear.mockReset();
  retain.mockReset();
  vi.spyOn(toast, "success").mockReturnValue("success");
  vi.spyOn(toast, "error").mockReturnValue("error");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ISS-14491 AC-3 Mark complete on a mixed selection (useSelectionMarkComplete)", () => {
  it("confirms an open Issue plus a Done Issue, writes only the open Issue, and keeps the Done Issue selected", async () => {
    mountSelection([OPEN_ISSUE, DONE_ISSUE], [OPEN_ROW, DONE_ROW]);

    const dialog = await openMarkComplete();
    expect(within(dialog).getByText(SKIPPED_ONE_OF_TWO)).toBeVisible();
    expect(within(dialog).getByText(CONTINUE_WITH_ONE)).toBeVisible();
    expect(listedRows(dialog)).toEqual(["Done issue (issue)"]);
    expect(requests).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: PROCEED_ONE }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      documentIds: [OPEN_ISSUE.id],
      status: IssueStatus.Done,
    });
    await waitFor(() =>
      expect(retain).toHaveBeenCalledExactlyOnceWith([DONE_ISSUE.id])
    );
    expect(clear).not.toHaveBeenCalled();
  });

  it("confirms an Issue plus a document, writes only the Issue, and keeps the document selected", async () => {
    mountSelection([OPEN_ISSUE, PRD], [PRD_ROW, OPEN_ROW]);

    const dialog = await openMarkComplete();
    expect(within(dialog).getByText(SKIPPED_ONE_OF_TWO)).toBeVisible();
    expect(within(dialog).getByText(CONTINUE_WITH_ONE)).toBeVisible();
    expect(listedRows(dialog)).toEqual(["Product doc (document)"]);
    expect(requests).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: PROCEED_ONE }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({
      documentIds: [OPEN_ISSUE.id],
      status: IssueStatus.Done,
    });
    await waitFor(() =>
      expect(retain).toHaveBeenCalledExactlyOnceWith([PRD.id])
    );
    expect(clear).not.toHaveBeenCalled();
  });

  it("writes nothing and keeps the whole selection when the confirmation is cancelled", async () => {
    mountSelection([OPEN_ISSUE, DONE_ISSUE], [OPEN_ROW, DONE_ROW]);

    const dialog = await openMarkComplete();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(requests).toEqual([]);
    expect(retain).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});

/** Open the selection menu, choose Mark complete and return its confirmation. */
async function openMarkComplete() {
  fireEvent.contextMenu(screen.getByTestId("row"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Mark complete" }));
  return await screen.findByRole("dialog");
}

/** The rows the confirmation lists as skipped. */
function listedRows(dialog: HTMLElement) {
  return within(dialog)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

function mountSelection(
  documents: readonly DocumentRowData[],
  selectedRows: readonly ArtifactBulkRow[]
) {
  const client = makeQueryClient();
  const QueryWrapper = createWrapperWithClient(client);
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        {
          method: "POST",
          path: `${BatchMutationRoute.DocumentsUpdateStatus}/v2`,
          respond: ({ body }: { body: unknown }) => {
            const parsed = statusBodySchema.parse(body);
            requests.push({
              documentIds: parsed.documentIds,
              status: parsed.status,
            });
            return { results: parsed.documentIds.map(batchItemApplied) };
          },
        },
      ]}
    >
      <QueryWrapper>
        <SelectionRow documents={documents} selectedRows={selectedRows} />
      </QueryWrapper>
    </AppCoreStoryProviders>
  );
}

/** One selected row whose menu is the production Mark complete renderer. */
function SelectionRow({
  documents,
  selectedRows,
}: Readonly<{
  documents: readonly DocumentRowData[];
  selectedRows: readonly ArtifactBulkRow[];
}>) {
  const selection = useTableBulkSelectionControls(
    selectedRows.map((row) => row.id),
    { clear, retain }
  );
  const { confirmationDialog, requestConfirmation } =
    useMixedBulkActionConfirmation();
  const markComplete = useSelectionMarkComplete(documents);
  const menu = useRowContextMenu<string>(() =>
    rowContextMenuContent([
      {
        key: "complete",
        items: [markComplete({ requestConfirmation, selectedRows, selection })],
      },
    ])
  );
  return (
    <>
      <div data-testid="row" {...menu.rowProps("row")}>
        Selected rows
      </div>
      {menu.menu}
      {confirmationDialog}
    </>
  );
}
