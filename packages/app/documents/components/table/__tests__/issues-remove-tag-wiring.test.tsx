import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  batchItemAppliedWithOutcome,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import {
  TagColor,
  TagEntityType,
  type TagSummary,
} from "@repo/api/src/types/tag";
import { ArtifactListBulkActions } from "@repo/app/artifacts/components/artifact-list-bulk-actions";
import { DocumentsListBulkActions } from "@repo/app/documents/components/index/documents-list-bulk-actions";
import { DocumentsSelectionBar } from "@repo/app/documents/components/table/documents-selection-bar";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import {
  BULK_REMOVE_TAG_ACTION_LABEL,
  BULK_TAG_ACTION_LABEL,
  BULK_TAG_EMPTY_LABEL,
} from "@repo/app/tags/lib/bulk-tag-labels";
import { toast } from "@repo/design-system/components/ui/sonner";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/vocabulary/priority-order";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const IDS = ["issue-a", "issue-b"];
const UNSELECTED = "issue-c";
const TAG = { id: "tag-review", name: "Needs review", color: TagColor.Blue };
const [ALPHA, BETA, GAMMA] = [
  { id: "tag-alpha", name: "Alpha", color: TagColor.Green },
  { id: "tag-beta", name: "Beta", color: TagColor.Red },
  { id: "tag-gamma", name: "Gamma", color: TagColor.Violet },
];
const CATALOG = [ALPHA, BETA, GAMMA];
const selectedIdsSchema = z.object({ entityIds: z.array(z.string()) });
const SelectionHostKind = {
  Documents: "documents",
  Issues: "issues",
} as const;
type SelectionHostKind =
  (typeof SelectionHostKind)[keyof typeof SelectionHostKind];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each([false, true])("ISS-13635 Issues bulk host, rail=%s", (rail) => {
  it("offers No priority through the Issues bulk host", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders
        apiRoutes={[]}
        enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
      >
        <TooltipProvider>
          <SelectionHost
            clear={vi.fn()}
            host={SelectionHostKind.Issues}
            retain={vi.fn()}
          />
        </TooltipProvider>
      </AppCoreStoryProviders>
    );
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    expect(
      await screen.findByRole("menuitem", { name: PRIORITY_LABEL_NONE })
    ).toBeVisible();
  });
});

describe.each([
  [SelectionHostKind.Issues, false],
  [SelectionHostKind.Issues, true],
  [SelectionHostKind.Documents, false],
  [SelectionHostKind.Documents, true],
] as const)(
  "Remove Tag production selection bar (ISS-13635, ISS-13801), host=%s, rail=%s",
  (host, rail) => {
    it("keeps the existing tag selection, exposes partial authority failures, and safely retries without changing an unselected row", async () => {
      const requests: unknown[] = [];
      const memberships = new Set([...IDS, UNSELECTED]);
      const clear = vi.fn();
      const retain = vi.fn();
      const success = vi.spyOn(toast, "success").mockReturnValue("success");
      const warning = vi.spyOn(toast, "warning").mockReturnValue("warning");
      const error = vi.spyOn(toast, "error").mockReturnValue("error");
      const [one, other] = rail ? ["artifact", "artifacts"] : ["item", "items"];
      const user = userEvent.setup();
      render(
        <AppCoreStoryProviders
          apiRoutes={[
            { method: "GET", path: "/tags", respond: () => [TAG] },
            {
              method: "POST",
              path: `${BatchMutationRoute.EntityTagsRemove}/v2`,
              respond: ({ body }) => {
                requests.push(body);
                return {
                  results: selectedIdsSchema.parse(body).entityIds.map((id) => {
                    if (id === IDS[1] && requests.length === 1) {
                      return batchItemFailed(
                        id,
                        BatchItemFailureCode.ArtifactsNotFound
                      );
                    }
                    const removed = memberships.delete(id);
                    return batchItemAppliedWithOutcome(
                      id,
                      removed
                        ? BatchItemAppliedOutcome.Removed
                        : BatchItemAppliedOutcome.NotPresent
                    );
                  }),
                };
              },
            },
          ]}
          enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
        >
          <TooltipProvider>
            <SelectionHost clear={clear} host={host} retain={retain} />
          </TooltipProvider>
        </AppCoreStoryProviders>
      );
      await user.click(
        screen.getByRole("button", {
          name: BULK_REMOVE_TAG_ACTION_LABEL,
        })
      );
      await user.click(await screen.findByRole("button", { name: TAG.name }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      );
      expect(requests).toEqual([
        { tagId: TAG.id, entityType: TagEntityType.Artifact, entityIds: IDS },
      ]);
      expect([...memberships]).toEqual([IDS[1], UNSELECTED]);
      expect(clear).not.toHaveBeenCalled();
      expect(retain).not.toHaveBeenCalled();
      expect(warning).toHaveBeenCalledExactlyOnceWith(
        `Removed "${TAG.name}" from 1 of 2 ${other}. 1 failed.`,
        { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
      );
      expect(success).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: TAG.name })).toBeEnabled()
      );
      await user.click(screen.getByRole("button", { name: TAG.name }));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: TAG.name })).toBeNull()
      );
      expect(requests).toEqual([
        { tagId: TAG.id, entityType: TagEntityType.Artifact, entityIds: IDS },
        { tagId: TAG.id, entityType: TagEntityType.Artifact, entityIds: IDS },
      ]);
      expect([...memberships]).toEqual([UNSELECTED]);
      expect(clear).not.toHaveBeenCalled();
      expect(retain).not.toHaveBeenCalled();
      expect(success).toHaveBeenCalledExactlyOnceWith(
        `Removed "${TAG.name}" from 1 ${one}`,
        { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
      );
      expect(error).not.toHaveBeenCalled();
    });
  }
);

describe.each([
  [SelectionHostKind.Issues, false],
  [SelectionHostKind.Issues, true],
  [SelectionHostKind.Documents, false],
  [SelectionHostKind.Documents, true],
] as const)(
  "Remove Tag lists the selection's tags (ISS-14334), host=%s, rail=%s",
  (host, rail) => {
    it("lists the union of the selected rows' tags in catalog order, and no tag outside it", async () => {
      renderSelection(host, rail, differingTags);
      expect(
        await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual([ALPHA.name, GAMMA.name]);
    });

    it("keeps Add Tag on the full catalog", async () => {
      renderSelection(host, rail, differingTags);
      expect(
        await openPickerOptions(BULK_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual(CATALOG.map((tag) => tag.name));
    });

    it("shows the picker's existing empty state when no selected row carries a tag", async () => {
      const user = userEvent.setup();
      renderSelection(host, rail, () => []);
      await user.click(
        screen.getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
      );
      const picker = await screen.findByRole("dialog");
      expect(
        await within(picker).findByText(BULK_TAG_EMPTY_LABEL)
      ).toBeVisible();
      expect(within(picker).queryAllByRole("button")).toEqual([]);
    });

    it("keeps the full catalog when a selected row's tags were not loaded", async () => {
      renderSelection(host, rail, (id) => (id === IDS[0] ? undefined : [BETA]));
      expect(
        await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual(CATALOG.map((tag) => tag.name));
    });
  }
);

describe.each([false, true])(
  "DocumentsSelectionBar Remove Tag lists the selection's tags (ISS-14334), rail=%s",
  (rail) => {
    it("lists the union of the selected rows' tags in catalog order", async () => {
      const rows = IDS.map((id) =>
        makeArtifact({ id, type: DocumentType.Doc, tags: differingTags(id) })
      );
      render(
        <AppCoreStoryProviders
          apiRoutes={[{ method: "GET", path: "/tags", respond: () => CATALOG }]}
          enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
        >
          <TooltipProvider>
            <DocumentsSelectionBar
              canBulkDelete={false}
              canBulkMove={false}
              canMerge={false}
              canUseDocumentActions
              onBulkDelete={vi.fn()}
              onBulkMove={vi.fn()}
              onClear={vi.fn()}
              onMerge={vi.fn()}
              onRetain={vi.fn()}
              selectedIds={IDS}
              selectedRows={rows}
            />
          </TooltipProvider>
        </AppCoreStoryProviders>
      );
      expect(
        await openPickerOptions(BULK_REMOVE_TAG_ACTION_LABEL, ALPHA.name)
      ).toEqual([ALPHA.name, GAMMA.name]);
    });
  }
);

describe.each([false, true])("Documents bulk host, rail=%s", (rail) => {
  it("offers Add Tag and Remove Tag and keeps the Issues-only No priority off Documents", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders
        apiRoutes={[]}
        enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
      >
        <TooltipProvider>
          <SelectionHost
            clear={vi.fn()}
            host={SelectionHostKind.Documents}
            retain={vi.fn()}
          />
        </TooltipProvider>
      </AppCoreStoryProviders>
    );
    expect(
      screen.getByRole("button", { name: BULK_TAG_ACTION_LABEL })
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    expect(
      screen.queryByRole("menuitem", { name: PRIORITY_LABEL_NONE })
    ).toBeNull();
  });
});

function SelectionHost({
  clear,
  host,
  retain,
  tagsFor = () => [TAG],
}: {
  clear: () => void;
  host: SelectionHostKind;
  retain: (ids: readonly string[]) => void;
  tagsFor?: (id: string) => TagSummary[] | undefined;
}) {
  const [ids, setIds] = useState(IDS);
  const props = {
    onClear: () => {
      clear();
      setIds([]);
    },
    onRetain: (next: readonly string[]) => {
      retain(next);
      setIds([...next]);
    },
  };
  if (host === SelectionHostKind.Documents) {
    return (
      <DocumentsListBulkActions
        documents={ids.map((id) =>
          makeArtifact({ id, type: DocumentType.Doc, tags: tagsFor(id) })
        )}
        {...props}
      />
    );
  }
  return (
    <ArtifactListBulkActions
      documents={ids.map((id) =>
        makeArtifact({
          id,
          type: DocumentType.Feature,
          status: IssueStatus.Todo,
          tags: tagsFor(id),
        })
      )}
      issueBulkEditing
      {...props}
    />
  );
}

async function openPickerOptions(label: string, firstOption: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: label }));
  const picker = await screen.findByRole("dialog");
  await within(picker).findByRole("button", { name: firstOption });
  return within(picker)
    .getAllByRole("button")
    .map((option) => option.textContent);
}

function renderSelection(
  host: SelectionHostKind,
  rail: boolean,
  tagsFor: (id: string) => TagSummary[] | undefined
) {
  render(
    <AppCoreStoryProviders
      apiRoutes={[{ method: "GET", path: "/tags", respond: () => CATALOG }]}
      enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
    >
      <TooltipProvider>
        <SelectionHost
          clear={vi.fn()}
          host={host}
          retain={vi.fn()}
          tagsFor={tagsFor}
        />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
}

function differingTags(id: string): TagSummary[] {
  return id === IDS[0] ? [GAMMA] : [ALPHA, GAMMA];
}
