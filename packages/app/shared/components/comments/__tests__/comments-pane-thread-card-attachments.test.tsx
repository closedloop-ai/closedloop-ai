import {
  type CollectionCapabilities,
  CommentPolicyKey,
} from "@repo/api/src/types/comment-capabilities";
import type { CommentAttachmentDto } from "@repo/api/src/types/comment-thread-dto";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ATTACH_FILES_LABEL } from "../../../lib/attach-files-label";
import { formatAttachmentSize } from "../../../lib/format-attachment-size";
import { REMOVE_ATTACHMENT_LABEL } from "../comment-control-labels";
import {
  capabilitiesFor,
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../comments-pane.fixtures";
import type { CommentsPaneCallbacks } from "../comments-pane-contract";
import {
  type CommentsPaneDrafts,
  editDraftKey,
  NO_ANCHOR_STATE_LABELS,
  replyDraftKey,
} from "../comments-pane-model";
import { CommentsPaneThreadCard } from "../comments-pane-thread-card";

const THREAD_ID = "thread-1";
const COMMENT_ID = "comment-root";
const NAMED_SPEC = /^spec\.pdf/;
const NAMED_SCREENSHOT = /^Screenshot\.png\d/;
const SCREENSHOT_URL = "https://files.example/screenshot.png";
const EDITING = {
  [editDraftKey(COMMENT_ID)]: { body: "Root", baseRevision: 3 },
};

const SPEC: CommentAttachmentDto = {
  downloadPath: "/comments/attachments/att-1",
  id: "att-1",
  mimeType: "application/pdf",
  name: "spec.pdf",
  size: 10,
};

const SCREENSHOT: CommentAttachmentDto = {
  downloadPath: "/comments/attachments/att-2",
  id: "att-2",
  mimeType: "image/png",
  name: "Screenshot.png",
  size: 2048,
};

function renderCard({
  attachments,
  callbacks = {},
  capabilities = capabilitiesFor(CommentPolicyKey.NativeDocument),
  drafts = {},
}: {
  attachments?: CommentAttachmentDto[];
  callbacks?: Partial<CommentsPaneCallbacks>;
  capabilities?: CollectionCapabilities;
  drafts?: CommentsPaneDrafts;
}) {
  const onSelectThread = vi.fn();
  const view = render(
    <CommentsPaneThreadCard
      anchorActive={false}
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      callbacks={{ onDraftChange: vi.fn(), onSelectThread, ...callbacks }}
      capabilities={capabilities}
      drafts={drafts}
      formatTimestamp={(iso) => iso}
      isPending={() => false}
      revealable={false}
      selected={false}
      submit={(_key, operation) => {
        operation();
      }}
      thread={makeThread({
        comments: [
          makeComment({
            attachments,
            body: "Root",
            id: COMMENT_ID,
            threadId: THREAD_ID,
          }),
        ],
        id: THREAD_ID,
      })}
    />
  );
  return { onSelectThread, view };
}

function pick(container: HTMLElement, files: File[]) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) {
    throw new Error("no file input");
  }
  fireEvent.change(input, { target: { files } });
}

describe("CommentsPaneThreadCard attachments (PLN-2187 T-6.8)", () => {
  it("opens a comment's file through the host without selecting the thread", () => {
    const onOpenAttachment = vi.fn();
    const { onSelectThread } = renderCard({
      attachments: [SPEC],
      callbacks: { onOpenAttachment },
    });

    const file = screen.getByRole("button", { name: NAMED_SPEC });
    expect(file).toHaveTextContent(formatAttachmentSize(SPEC.size ?? 0));
    fireEvent.click(file);

    expect(onOpenAttachment).toHaveBeenCalledWith(SPEC);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("shows an image's preview, opens it for inspection, and keeps its file openable", () => {
    const onOpenAttachment = vi.fn();
    const { onSelectThread } = renderCard({
      attachments: [SCREENSHOT, SPEC],
      callbacks: {
        attachmentPreviewUrl: ({ id }) =>
          id === SCREENSHOT.id ? SCREENSHOT_URL : undefined,
        onOpenAttachment,
      },
    });

    const previews = screen.getAllByRole("img", { name: SCREENSHOT.name });
    expect(previews).toHaveLength(1);
    expect(previews[0]).toHaveAttribute("src", SCREENSHOT_URL);
    expect(screen.getAllByRole("img")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: NAMED_SCREENSHOT }));
    expect(onOpenAttachment).toHaveBeenCalledWith(SCREENSHOT);

    fireEvent.click(screen.getByRole("button", { name: SCREENSHOT.name }));
    const dialog = screen.getByRole("dialog", { name: SCREENSHOT.name });
    expect(
      within(dialog).getByRole("img", { name: SCREENSHOT.name })
    ).toHaveAttribute("src", SCREENSHOT_URL);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("does not select the thread when the preview dialog's backdrop is clicked", () => {
    const { onSelectThread } = renderCard({
      attachments: [SCREENSHOT],
      callbacks: {
        attachmentPreviewUrl: () => SCREENSHOT_URL,
        onOpenAttachment: vi.fn(),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: SCREENSHOT.name }));
    const overlay = document.querySelector(DIALOG_OVERLAY_SELECTOR);
    expect(overlay).toBeInstanceOf(HTMLElement);

    if (overlay) {
      fireEvent.click(overlay);
    }

    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("drops a preview that fails to load and keeps the file's chip", () => {
    renderCard({
      attachments: [SCREENSHOT],
      callbacks: {
        attachmentPreviewUrl: () => SCREENSHOT_URL,
        onOpenAttachment: vi.fn(),
      },
    });

    fireEvent.error(screen.getByRole("img", { name: SCREENSHOT.name }));

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: NAMED_SCREENSHOT })
    ).toBeInTheDocument();
  });

  it("lists a file by name without a control when the host cannot open it", () => {
    renderCard({ attachments: [SPEC] });

    expect(screen.getByText(SPEC.name)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: NAMED_SPEC })
    ).not.toBeInTheDocument();
  });

  it("sends a reply with the files it still holds after one is removed", async () => {
    const onReply = vi.fn<NonNullable<CommentsPaneCallbacks["onReply"]>>(() =>
      Promise.resolve()
    );
    const {
      view: { container },
    } = renderCard({
      callbacks: { onReply },
      drafts: { [replyDraftKey(THREAD_ID)]: { body: "see attached" } },
    });
    const kept = new File(["b"], "kept.pdf", { type: "application/pdf" });
    const dropped = new File(["a"], "dropped.pdf", {
      type: "application/pdf",
    });

    expect(
      screen.getByRole("button", { name: ATTACH_FILES_LABEL })
    ).toBeInTheDocument();
    pick(container, [dropped, kept]);
    const removes = screen.getAllByRole("button", {
      name: REMOVE_ATTACHMENT_LABEL,
    });
    expect(removes).toHaveLength(2);
    expect(removes[0]).toHaveAccessibleDescription(dropped.name);
    fireEvent.click(removes[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    await waitFor(() =>
      expect(onReply).toHaveBeenCalledWith(THREAD_ID, {
        attachments: [expect.any(File)],
        body: "see attached",
      })
    );
    const sent = onReply.mock.calls[0]?.[1].attachments;
    expect(sent?.map(({ name }) => name)).toEqual([kept.name]);
  });

  it("keeps a file picked while the reply is in flight staged once the reply lands", async () => {
    let land: () => void = () => undefined;
    const onReply = vi.fn<NonNullable<CommentsPaneCallbacks["onReply"]>>(
      () =>
        new Promise<void>((resolve) => {
          land = resolve;
        })
    );
    const {
      view: { container },
    } = renderCard({
      callbacks: { onReply },
      drafts: { [replyDraftKey(THREAD_ID)]: { body: "see attached" } },
    });
    const sent = new File(["a"], "sent.pdf", { type: "application/pdf" });
    const later = new File(["b"], "later.pdf", { type: "application/pdf" });

    pick(container, [sent]);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    pick(container, [later]);
    land();

    await waitFor(() =>
      expect(screen.queryByText(sent.name)).not.toBeInTheDocument()
    );
    expect(screen.getByText(later.name)).toBeInTheDocument();
  });

  it("edits the comment's files as Liveblocks' edit composer does, applying them on Save", async () => {
    const onEdit = vi.fn<NonNullable<CommentsPaneCallbacks["onEdit"]>>(() =>
      Promise.resolve()
    );
    const notes = { ...SPEC, id: "att-2", name: "notes.txt" };
    const {
      view: { container },
    } = renderCard({
      attachments: [SPEC, notes],
      callbacks: { onEdit, onOpenAttachment: vi.fn() },
      drafts: EDITING,
    });
    const added = new File(["c"], "added.pdf", { type: "application/pdf" });

    expect(
      screen.queryByRole("button", { name: NAMED_SPEC })
    ).not.toBeInTheDocument();
    const removes = screen.getAllByRole("button", {
      name: REMOVE_ATTACHMENT_LABEL,
    });
    expect(removes[0]).toHaveAccessibleDescription(SPEC.name);
    fireEvent.click(removes[0] as HTMLElement);
    pick(container, [added]);
    expect(
      screen
        .getAllByRole("button", { name: REMOVE_ATTACHMENT_LABEL })
        .map((remove) => remove.getAttribute("aria-describedby"))
        .map((id) => document.getElementById(id ?? "")?.textContent)
    ).toEqual([notes.name, added.name]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onEdit).toHaveBeenCalledWith(COMMENT_ID, {
        attachments: [expect.any(File)],
        body: "Root",
        expectedRevision: 3,
        removedAttachmentIds: [SPEC.id],
      })
    );
    const sent = onEdit.mock.calls[0]?.[1].attachments;
    expect(sent?.map(({ name }) => name)).toEqual([added.name]);
  });

  it("keeps an edited comment's files read-only without Attach", () => {
    renderCard({
      attachments: [SPEC],
      callbacks: { onEdit: vi.fn() },
      capabilities: FULL_CAPABILITIES,
      drafts: EDITING,
    });

    expect(
      screen.getByRole("textbox", { name: "Edit comment" })
    ).toBeInTheDocument();
    expect(screen.getByText(SPEC.name)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: REMOVE_ATTACHMENT_LABEL })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ATTACH_FILES_LABEL })
    ).not.toBeInTheDocument();
  });

  it("offers no attach control where the collection does not grant Attach", () => {
    renderCard({
      callbacks: { onReply: vi.fn() },
      capabilities: FULL_CAPABILITIES,
    });
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));

    expect(
      screen.getByRole("textbox", { name: "Reply to comment" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ATTACH_FILES_LABEL })
    ).not.toBeInTheDocument();
  });
});

const DIALOG_OVERLAY_SELECTOR = '[data-slot="dialog-overlay"]';
