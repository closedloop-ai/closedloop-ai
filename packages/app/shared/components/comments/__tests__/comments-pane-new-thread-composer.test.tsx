import { maxAttachmentSizeBytesForMimeType } from "@repo/api/src/types/attachment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { toast } from "@repo/design-system/components/ui/sonner";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ATTACH_FILES_LABEL } from "../../../lib/attach-files-label";
import { attachmentTooLargeMessage } from "../../../lib/attachment-size-limit";
import { capabilitiesFor } from "../comments-pane.fixtures";
import type { CommentsPaneComposerTarget } from "../comments-pane-model";
import { NEW_THREAD_DRAFT_KEY } from "../comments-pane-model";
import { NewThreadComposer } from "../comments-pane-new-thread-composer";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn() },
}));

const ARTIFACT_TARGET: CommentsPaneComposerTarget = {
  anchor: { kind: CommentAnchorKind.Artifact },
};

function renderComposer(
  props: Partial<Parameters<typeof NewThreadComposer>[0]> = {}
) {
  const onCreateThread = vi.fn(() => Promise.resolve());
  const onDraftChange = vi.fn();
  const view = render(
    <NewThreadComposer
      capabilities={capabilitiesFor(CommentPolicyKey.NativeDocument)}
      composerTarget={ARTIFACT_TARGET}
      disabled={false}
      drafts={{ [NEW_THREAD_DRAFT_KEY]: { body: "draft" } }}
      isPending={() => false}
      onCreateThread={onCreateThread}
      onDraftChange={onDraftChange}
      submit={(_key, operation) => {
        operation();
      }}
      {...props}
    />
  );
  return { onCreateThread, onDraftChange, view };
}

describe("NewThreadComposer (PLN-2187 T-6.8, C15 follow-ups)", () => {
  it("creates the thread with the files picked for it", async () => {
    const {
      onCreateThread,
      view: { container },
    } = renderComposer();
    const picked = new File(["a"], "a.pdf", { type: "application/pdf" });
    expect(
      screen.getByRole("button", { name: ATTACH_FILES_LABEL })
    ).toBeInTheDocument();
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    fireEvent.change(input as HTMLInputElement, {
      target: { files: [picked] },
    });
    expect(screen.getByText(picked.name)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(onCreateThread).toHaveBeenCalledWith({
        anchor: ARTIFACT_TARGET.anchor,
        attachments: [picked],
        body: "draft",
      })
    );
    await waitFor(() =>
      expect(screen.queryByText(picked.name)).not.toBeInTheDocument()
    );
  });

  it("keeps a file picked while the create is in flight staged once the create lands", async () => {
    let land: () => void = () => undefined;
    const onCreateThread = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          land = resolve;
        })
    );
    const {
      view: { container },
    } = renderComposer({ onCreateThread });
    const sent = new File(["a"], "sent.pdf", { type: "application/pdf" });
    const later = new File(["b"], "later.pdf", { type: "application/pdf" });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');

    fireEvent.change(input as HTMLInputElement, { target: { files: [sent] } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    fireEvent.change(input as HTMLInputElement, { target: { files: [later] } });
    land();

    await waitFor(() =>
      expect(screen.queryByText(sent.name)).not.toBeInTheDocument()
    );
    expect(screen.getByText(later.name)).toBeInTheDocument();
  });

  it("turns a file over its type's ceiling away when it is picked, and stages the rest", () => {
    const {
      view: { container },
    } = renderComposer();
    const huge = new File(["a"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(huge, "size", {
      value: maxAttachmentSizeBytesForMimeType(huge.type) + 1,
    });
    const fits = new File(["b"], "fits.pdf", { type: "application/pdf" });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');

    fireEvent.change(input as HTMLInputElement, {
      target: { files: [huge, fits] },
    });

    expect(toast.error).toHaveBeenCalledWith(attachmentTooLargeMessage(huge));
    expect(screen.queryByText(huge.name)).not.toBeInTheDocument();
    expect(screen.getByText(fits.name)).toBeInTheDocument();
  });

  it("gives a selection target the composer's Cancel, which drops the target and its draft", () => {
    const onCancelTarget = vi.fn();
    const { onDraftChange } = renderComposer({ onCancelTarget });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onDraftChange).toHaveBeenCalledWith(NEW_THREAD_DRAFT_KEY, null);
    expect(onCancelTarget).toHaveBeenCalledTimes(1);
  });

  it("has no Cancel without a target to drop", () => {
    renderComposer();

    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument();
  });

  it("moves focus into the field for each new focus key", () => {
    const { view } = renderComposer({ focusKey: null });
    const field = screen.getByRole("textbox");
    expect(field).not.toHaveFocus();

    view.rerender(
      <NewThreadComposer
        capabilities={capabilitiesFor(CommentPolicyKey.NativeDocument)}
        composerTarget={ARTIFACT_TARGET}
        disabled={false}
        drafts={{}}
        focusKey="selection-1"
        isPending={() => false}
        onCreateThread={vi.fn()}
        onDraftChange={vi.fn()}
        submit={vi.fn()}
      />
    );

    expect(screen.getByRole("textbox")).toHaveFocus();
  });
});
