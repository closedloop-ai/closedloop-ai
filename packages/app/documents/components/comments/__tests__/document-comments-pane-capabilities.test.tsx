import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentReactionEmoji } from "@repo/api/src/types/comment-thread-dto";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reactionDescription } from "../../../../shared/components/comments/comment-control-labels";
import type { CommentsPaneComposerRenderProps } from "../../../../shared/components/comments/comments-pane-composer";
import {
  COMMENTS_NARROW_QUERY,
  COMMENTS_PANE_TITLE,
  commentsPaneFilterLabel,
} from "../../../../shared/components/comments/comments-pane-model";
import { CommentsPaneToggleLabel } from "../../../../shared/components/comments/comments-pane-toggle";
import { CommentsPaneWidthKey } from "../../../../shared/components/comments/use-comments-pane-state";
import { ATTACH_FILES_LABEL } from "../../../../shared/lib/attach-files-label";
import {
  card,
  DOCUMENT_ID,
  DOCUMENT_THREAD,
  MENTIONS,
  mentionComposer,
  RESOLVED_THREAD,
  renderDocumentPage,
  SPEC,
  TEXT_THREAD,
} from "./document-comments-pane-harness";

const mocks = vi.hoisted(() => ({ source: null as unknown }));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => mocks.source,
  })
);
vi.mock("@repo/app/users/components/org-mention-composer", () => ({
  renderOrgMentionPaneComposer: (props: CommentsPaneComposerRenderProps) =>
    mentionComposer(props),
}));
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: "org-1" },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  DocSyncRoom: ({ children }: { children: ReactNode }) => children,
  useDocSyncRoom: () => ({ room: null, failed: false }),
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: () => undefined,
}));

const SPEC_NAME = /^spec\.pdf/;
const RESIZE_LABEL = "Resize comments rail";

function renderDocument() {
  return renderDocumentPage((source) => {
    mocks.source = source;
  });
}

afterEach(() => {
  globalThis.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("a document comments rail, its capabilities (PLN-2250 AC-010)", () => {
  it("sends a reply, a resolve, a reopen, an edit and a delete", async () => {
    const { source } = renderDocument();
    const open = within(await card(DOCUMENT_THREAD.id));

    await userEvent.click(
      open.getByRole("button", { name: "Reply to comment" })
    );
    await userEvent.type(
      open.getByRole("textbox", { name: "Reply to comment" }),
      "Yes"
    );
    await userEvent.click(
      open.getByRole("button", { name: "Send Reply to comment" })
    );
    await waitFor(() =>
      expect(source.reply).toHaveBeenCalledWith(
        DOCUMENT_THREAD.id,
        expect.objectContaining({ body: "Yes", mentions: MENTIONS })
      )
    );

    await userEvent.click(
      open.getByRole("button", { name: "Resolve comment" })
    );
    await waitFor(() =>
      expect(source.resolve).toHaveBeenCalledWith(DOCUMENT_THREAD.id)
    );

    await userEvent.click(
      within(await card(RESOLVED_THREAD.id)).getByRole("button", {
        name: "Reopen comment",
      })
    );
    await waitFor(() =>
      expect(source.reopen).toHaveBeenCalledWith(RESOLVED_THREAD.id)
    );

    await userEvent.click(open.getByRole("button", { name: "Edit comment" }));
    await userEvent.click(
      open.getByRole("button", { name: "Send Edit comment" })
    );
    await waitFor(() =>
      expect(source.update).toHaveBeenCalledWith(
        "comment-doc",
        expect.anything()
      )
    );

    await userEvent.click(
      within(await card(TEXT_THREAD.id)).getByRole("button", {
        name: "Delete thread",
      })
    );
    await waitFor(() =>
      expect(source.delete).toHaveBeenCalledWith(TEXT_THREAD.comments[0]?.id)
    );
  });

  it("sends a new thread's mentions and staged file", async () => {
    const { source } = renderDocument();
    await card(DOCUMENT_THREAD.id);
    const composer = screen.getByRole("textbox", { name: "Add a comment" });
    await userEvent.type(composer, "New");
    const input =
      composer.parentElement?.querySelector<HTMLInputElement>(
        'input[type="file"]'
      );
    if (!input) {
      throw new Error(`no ${ATTACH_FILES_LABEL} input`);
    }
    const file = new File(["a"], "notes.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });

    await userEvent.click(
      screen.getByRole("button", { name: "Send Add a comment" })
    );

    await waitFor(() =>
      expect(source.createThread).toHaveBeenCalledWith(
        DOCUMENT_ID,
        expect.objectContaining({ body: "New", mentions: MENTIONS })
      )
    );
    await waitFor(() =>
      expect(source.startAttachmentUpload).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ name: file.name })
      )
    );
  });

  it("toggles a reaction and opens an attachment", async () => {
    const { source } = renderDocument();
    const open = within(await card(DOCUMENT_THREAD.id));

    await userEvent.click(
      open.getByRole("button", {
        name: reactionDescription(CommentReactionEmoji.ThumbsUp, 1),
      })
    );
    await waitFor(() =>
      expect(source.unreact).toHaveBeenCalledWith(
        "comment-doc",
        CommentReactionEmoji.ThumbsUp
      )
    );

    await userEvent.click(open.getByRole("button", { name: SPEC_NAME }));
    await waitFor(() =>
      expect(source.attachmentDownloadUrl).toHaveBeenCalledWith(SPEC.id)
    );
  });

  it("filters to the content-anchored threads", async () => {
    renderDocument();
    await card(DOCUMENT_THREAD.id);

    await userEvent.click(
      screen.getByRole("button", { name: commentsPaneFilterLabel("all", true) })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: commentsPaneFilterLabel(CommentAnchorKind.Text),
      })
    );

    expect(await card(TEXT_THREAD.id)).toBeInTheDocument();
    expect(
      document.querySelector(`[data-thread-id="${DOCUMENT_THREAD.id}"]`)
    ).toBeNull();
  });

  it("remembers its width across a remount", async () => {
    const { remount } = renderDocument();
    const separator = await screen.findByRole("separator", {
      name: RESIZE_LABEL,
    });
    const before = Number(separator.getAttribute("aria-valuenow"));

    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    const after = Number(
      globalThis.localStorage.getItem(CommentsPaneWidthKey.DocumentArtifact)
    );
    expect(after).toBeGreaterThan(before);

    remount();
    expect(
      await screen.findByRole("separator", { name: RESIZE_LABEL })
    ).toHaveAttribute("aria-valuenow", String(after));
  });

  it("opens as a sheet at a narrow width", async () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string): MediaQueryList => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => false,
        matches: query === COMMENTS_NARROW_QUERY,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      })
    );
    renderDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: CommentsPaneToggleLabel.Show })
    );

    expect(
      await screen.findByRole("dialog", { name: COMMENTS_PANE_TITLE })
    ).toBeVisible();
  });
});
