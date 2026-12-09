import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import {
  ARTIFACT_EDIT_BAR_LABEL,
  DOCUMENT_TOOLBAR_LABEL,
} from "@repo/app/documents/components/artifact-canvas-toolbar";
import { priorityTriggerLabel } from "@repo/app/documents/components/artifact-field-menus";
import {
  ARTIFACT_VERSION_BACK_TO_LATEST,
  ARTIFACT_VERSION_READ_ONLY_NOTE,
} from "@repo/app/documents/components/detail-design/artifact-version-control";
import { ArtifactTypeIcons } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { ATTACH_FILES_LABEL } from "@repo/app/shared/lib/attach-files-label";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  ASSIGNEE_TRIGGER,
  HIDDEN_UNTIL_EDITOR_READY,
  LATEST_VERSION,
  precedes,
  renderScaffold,
  SPEC,
  STATUS_TRIGGER,
  TEAMMATE_OPTION,
  topRow,
} from "./artifact-toolbar-scaffold-harness";
import { DOCUMENT_PATH, TEAMMATE } from "./document-shell-details-fixtures";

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
  RichTextToolbar: () => <div data-testid="formatting-controls" />,
}));
const editorBodyProbe = vi.hoisted(() => ({
  onChange: undefined as ((markdown: string) => void) | undefined,
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: (props: {
    onChange?: (markdown: string) => void;
  }) => {
    editorBodyProbe.onChange = props.onChange;
    return <div data-testid="editor-body" />;
  },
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

describe("document scaffold Artifact toolbar (ISS-13533)", () => {
  it("is the design's canvas toolbar: a named region holding the top row, and the text controls in its edit bar", () => {
    renderScaffold();
    const toolbar = screen.getByRole("region", {
      name: DOCUMENT_TOOLBAR_LABEL,
    });

    expect(toolbar.contains(topRow())).toBe(true);
    expect(
      within(toolbar)
        .getByRole("toolbar", { name: ARTIFACT_EDIT_BAR_LABEL })
        .contains(screen.getByTestId("formatting-controls"))
    ).toBe(true);
  });

  it("puts the slug, key fields and Attach files beside the version controls, with the text controls in a row under them", () => {
    const { document } = renderScaffold();
    const row = topRow();

    expect(within(row).getByText(document.slug ?? "")).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: STATUS_TRIGGER })
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("combobox", { name: ASSIGNEE_TRIGGER })
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("combobox", {
        name: priorityTriggerLabel(document.priority ?? null),
      })
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Publish" })
    ).toBeInTheDocument();

    const formatting = screen.getByTestId("formatting-controls");
    expect(row.contains(formatting)).toBe(false);
    expect(precedes(row, formatting)).toBe(true);
  });

  it("lists the files under the toolbar and above the body", async () => {
    renderScaffold();

    const listed = await screen.findByRole("button", {
      name: `Delete ${SPEC.filename}`,
    });

    expect(precedes(screen.getByTestId("formatting-controls"), listed)).toBe(
      true
    );
    expect(precedes(listed, screen.getByTestId("editor-body"))).toBe(true);
  });

  it("drops the text controls and Publish on an older version, keeping Attach files, the files and Restore Version", async () => {
    renderScaffold({ currentVersion: LATEST_VERSION - 2 });

    expect(
      await screen.findByRole("button", { name: `Delete ${SPEC.filename}` })
    ).toBeInTheDocument();
    const row = topRow();
    expect(
      within(row).getByRole("button", { name: ATTACH_FILES_LABEL })
    ).toBeEnabled();
    expect(
      within(row).getByRole("button", { name: "Restore Version" })
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByTestId("formatting-controls")).toBeNull();
  });

  it("marks an older version read-only with the design's Back to latest, and the latest version with neither", async () => {
    const { onVersionChange } = renderScaffold({
      currentVersion: LATEST_VERSION - 2,
    });
    const row = topRow();

    expect(
      within(row).getByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole("button", { name: ARTIFACT_VERSION_BACK_TO_LATEST })
    );
    expect(onVersionChange).toHaveBeenCalledWith(LATEST_VERSION);
  });

  it("keeps the latest version's Restore Version without the older-version controls", () => {
    renderScaffold();
    const row = topRow();

    expect(
      within(row).getByRole("button", { name: "Restore Version" })
    ).toBeEnabled();
    expect(within(row).queryByText(ARTIFACT_VERSION_READ_ONLY_NOTE)).toBeNull();
    expect(
      within(row).queryByRole("button", {
        name: ARTIFACT_VERSION_BACK_TO_LATEST,
      })
    ).toBeNull();
  });

  it("warns before deleting a file the body references, and deletes only once confirmed", async () => {
    const { requests } = renderScaffold();
    const user = userEvent.setup();
    const deletePath = `${DOCUMENT_PATH}/attachments/${SPEC.id}`;

    await user.click(
      await screen.findByRole("button", { name: `Delete ${SPEC.filename}` })
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(requests("DELETE", deletePath)).toEqual([]);

    await user.click(
      within(dialog).getByRole("button", { name: "Delete attachment" })
    );

    await waitFor(() => expect(requests("DELETE", deletePath)).toHaveLength(1));
  });

  it("keeps the top row and the files reachable while the editor is not ready", async () => {
    renderScaffold();

    const listed = await screen.findByRole("button", {
      name: `Delete ${SPEC.filename}`,
    });

    expect(
      screen.getByTestId("editor-body").closest(HIDDEN_UNTIL_EDITOR_READY)
    ).not.toBeNull();
    expect(
      screen
        .getByTestId("formatting-controls")
        .closest(HIDDEN_UNTIL_EDITOR_READY)
    ).not.toBeNull();
    expect(topRow().closest(HIDDEN_UNTIL_EDITOR_READY)).toBeNull();
    expect(
      screen
        .getByRole("button", { name: ATTACH_FILES_LABEL })
        .closest(HIDDEN_UNTIL_EDITOR_READY)
    ).toBeNull();
    expect(
      screen
        .getByRole("button", { name: STATUS_TRIGGER })
        .closest(HIDDEN_UNTIL_EDITOR_READY)
    ).toBeNull();
    expect(listed.closest(HIDDEN_UNTIL_EDITOR_READY)).toBeNull();
  });

  it("keeps Publish and Restore Version out of reach until the editor is ready", () => {
    renderScaffold();
    act(() => editorBodyProbe.onChange?.(""));

    const publish = screen.getByRole("button", { name: "Publish" });
    expect(publish).toBeEnabled();
    expect(publish.closest(HIDDEN_UNTIL_EDITOR_READY)).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Restore Version" })
        .closest(HIDDEN_UNTIL_EDITOR_READY)
    ).not.toBeNull();
  });

  it("warns before deleting a referenced file while the editor has reported an unsynced empty body", async () => {
    const { requests } = renderScaffold();
    const user = userEvent.setup();

    const listed = await screen.findByRole("button", {
      name: `Delete ${SPEC.filename}`,
    });
    act(() => editorBodyProbe.onChange?.(""));
    await user.click(listed);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(
      requests("DELETE", `${DOCUMENT_PATH}/attachments/${SPEC.id}`)
    ).toEqual([]);
  });

  it("leads an issue's slug with the issue icon", () => {
    const { document } = renderScaffold({ type: DocumentType.Feature });
    const slugIcon = screen
      .getByText(document.slug ?? "")
      .parentElement?.querySelector("svg");

    const issueIcon = render(
      <ArtifactTypeIcons.Issue />
    ).container.querySelector("svg");

    expect(slugIcon).toBeInstanceOf(SVGElement);
    expect(slugIcon?.innerHTML).toBe(issueIcon?.innerHTML);
  });

  it("offers Attach files on a blank document, with no file list", async () => {
    const { requests } = renderScaffold({ attachments: [], content: "" });

    expect(
      within(topRow()).getByRole("button", { name: ATTACH_FILES_LABEL })
    ).toBeEnabled();
    await waitFor(() =>
      expect(
        requests("GET", `${DOCUMENT_PATH}/attachments`).length
      ).toBeGreaterThan(0)
    );
    expect(
      screen.queryByRole("button", { name: `Delete ${SPEC.filename}` })
    ).toBeNull();
  });
});

describe("document scaffold Artifact toolbar writes (ISS-13533 AC-2)", () => {
  it("writes a status picked in the top row", async () => {
    const { requests } = renderScaffold();
    const user = userEvent.setup();

    await user.click(
      within(topRow()).getByRole("button", { name: STATUS_TRIGGER })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Done, Approved" })
    );

    await waitFor(() =>
      expect(requests("PUT", DOCUMENT_PATH)).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            status: DocumentStatus.Approved,
            surface: ArtifactStatusEditSurface.Detail,
          }),
        }),
      ])
    );
  });

  it("writes a priority picked in the top row", async () => {
    const { document, requests } = renderScaffold();
    const user = userEvent.setup();

    await user.click(
      within(topRow()).getByRole("combobox", {
        name: priorityTriggerLabel(document.priority ?? null),
      })
    );
    await user.click(
      await screen.findByRole("option", {
        name: PRIORITY_LABELS[Priority.Urgent],
      })
    );

    await waitFor(() =>
      expect(requests("PUT", DOCUMENT_PATH)).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({ priority: Priority.Urgent }),
        }),
      ])
    );
  });

  it("writes an assignee picked in the top row", async () => {
    const { requests } = renderScaffold();
    const user = userEvent.setup();

    await user.click(
      within(topRow()).getByRole("combobox", { name: ASSIGNEE_TRIGGER })
    );
    await user.click(
      await screen.findByRole("option", { name: TEAMMATE_OPTION })
    );

    await waitFor(() =>
      expect(requests("PUT", DOCUMENT_PATH)).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({ assigneeId: TEAMMATE.id }),
        }),
      ])
    );
  });
});
