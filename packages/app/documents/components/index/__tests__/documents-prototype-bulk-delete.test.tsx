import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentsPrototypeBulkActions } from "@repo/app/documents/components/index/documents-prototype-bulk-actions";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { toast } from "@repo/design-system/components/ui/sonner";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const IDS = ["issue-a", "issue-b"];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Documents prototype bulk Delete", () => {
  it("deletes nothing and reports nothing when the selection empties under the open dialog", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("success");
    const warning = vi.spyOn(toast, "warning").mockReturnValue("warning");
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    const deleteRequest = vi.fn(() => ({ deleted: true }));
    const routes: FixtureRoute[] = IDS.map((id) => ({
      method: "DELETE",
      path: `/documents/${id}`,
      respond: deleteRequest,
    }));
    const user = userEvent.setup();
    const { rerender } = render(host(routes, IDS.map(issue)));

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("dialog");
    rerender(host(routes, []));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Delete",
      })
    );

    expect(success).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(deleteRequest).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

function host(routes: FixtureRoute[], documents: DocumentWithProject[]) {
  return (
    <AppCoreStoryProviders apiRoutes={routes}>
      <TooltipProvider>
        <DocumentsPrototypeBulkActions
          documents={documents}
          onClear={vi.fn()}
          onRetain={vi.fn()}
        />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
}

function issue(id: string): DocumentWithProject {
  return makeArtifact({
    id,
    type: DocumentType.Feature,
    status: IssueStatus.Todo,
  });
}
