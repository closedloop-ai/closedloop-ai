import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { ATTACH_FILES_LABEL } from "@repo/app/shared/lib/attach-files-label";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DOCUMENT_EDITOR_DETAILS_TEST_ID } from "../document-editor-details";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import { documentDetail } from "./document-shell-details-fixtures";

vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/collaboration/client/doc-sync-room")
  >()),
  DocSyncRoom: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: vi.fn(),
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../document-sessions-tab", () => ({
  DocumentSessionsTab: () => null,
}));
vi.mock("../document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));
vi.mock("../move-entity-dialog", () => ({
  MoveEntityDialog: () => null,
}));
vi.mock("../comments/document-artifact-comments-pane", () => ({
  DocumentArtifactCommentsPane: () => null,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: null, isLoading: false }),
  useOrganizationUsers: () => ({ data: [] }),
}));

function renderScaffold() {
  render(
    <AppCoreStoryProviders>
      <DocumentEditorScaffold
        currentVersion={4}
        deleteDialogTitle="PRD"
        document={documentDetail()}
        onVersionChange={vi.fn()}
      />
    </AppCoreStoryProviders>
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
    button: 0,
    ctrlKey: false,
  });
}

describe("document scaffold Details tab (ISS-12859)", () => {
  it("draws the shared sections and no Attach files", () => {
    renderScaffold();
    const details = screen.getByTestId(DOCUMENT_EDITOR_DETAILS_TEST_ID);

    expect(
      details.querySelector(
        detailsTabGroupSelector(DetailsTabGroupId.ArtifactDetails)
      )
    ).not.toBeNull();
    expect(
      within(details).queryByRole("button", { name: ATTACH_FILES_LABEL })
    ).toBeNull();
  });
});
