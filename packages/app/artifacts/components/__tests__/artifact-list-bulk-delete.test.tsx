import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { ArtifactListBulkActions } from "@repo/app/artifacts/components/artifact-list-bulk-actions";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { toast } from "@repo/design-system/components/ui/sonner";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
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

const IDS = ["issue-a", "issue-b"];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each([false, true])("Issues bulk Delete, rail=%s", (rail) => {
  it("reports a clean delete once with the deleted count", async () => {
    const fixture = mountDelete(rail, []);

    await fixture.confirmDelete();

    await waitFor(() =>
      expect(fixture.success).toHaveBeenCalledExactlyOnceWith("Deleted 2 items")
    );
    expect(fixture.warning).not.toHaveBeenCalled();
    expect(fixture.error).not.toHaveBeenCalled();
    expect(fixture.clear).toHaveBeenCalledOnce();
  });

  it("reports a partial delete in one warning and keeps the failed row selected", async () => {
    const fixture = mountDelete(rail, ["issue-b"]);

    await fixture.confirmDelete();

    await waitFor(() =>
      expect(fixture.warning).toHaveBeenCalledExactlyOnceWith(
        "Deleted 1 of 2 items. 1 failed."
      )
    );
    expect(fixture.error).not.toHaveBeenCalled();
    expect(fixture.success).not.toHaveBeenCalled();
    expect(fixture.retain).toHaveBeenCalledWith(["issue-b"]);
  });

  it("names the refused request once through the shared error toast when no row deleted", async () => {
    const fixture = mountDelete(rail, IDS);

    await fixture.confirmDelete();

    await waitFor(() =>
      expect(fixture.error).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        expect.objectContaining({ description: expect.any(String) })
      )
    );
    expect(fixture.error).not.toHaveBeenCalledWith(
      BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.OutcomeUnknown]
    );
    expect(fixture.warning).not.toHaveBeenCalled();
    expect(fixture.retain).toHaveBeenCalledWith(IDS);
  });
});

function mountDelete(rail: boolean, failingIds: readonly string[]) {
  const success = vi.spyOn(toast, "success").mockReturnValue("success");
  const warning = vi.spyOn(toast, "warning").mockReturnValue("warning");
  const error = vi.spyOn(toast, "error").mockReturnValue("error");
  const clear = vi.fn();
  const retain = vi.fn();
  const routes: FixtureRoute[] = IDS.map((id) => ({
    method: "DELETE",
    path: `/documents/${id}`,
    ...(failingIds.includes(id) ? { status: 500 } : {}),
    respond: () => ({ deleted: true }),
  }));
  const user = userEvent.setup();
  render(
    <AppCoreStoryProviders
      apiRoutes={routes}
      enabledFlags={rail ? [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY] : []}
    >
      <TooltipProvider>
        <SelectionHost clear={clear} retain={retain} />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
  const confirmDelete = async () => {
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  };
  return { confirmDelete, success, warning, error, clear, retain };
}

function SelectionHost({
  clear,
  retain,
}: {
  clear: () => void;
  retain: (ids: readonly string[]) => void;
}) {
  const [ids, setIds] = useState(IDS);
  return (
    <ArtifactListBulkActions
      documents={ids.map((id) =>
        makeArtifact({
          id,
          type: DocumentType.Feature,
          status: IssueStatus.Todo,
        })
      )}
      issueBulkEditing
      onClear={() => {
        clear();
        setIds([]);
      }}
      onRetain={(next) => {
        retain(next);
        setIds([...next]);
      }}
    />
  );
}
