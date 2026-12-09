import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CommentsPaneContent } from "../../../shared/components/comments/comments-pane";
import {
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../../../shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneCallbacks } from "../../../shared/components/comments/comments-pane-contract";
import {
  CommentsPaneLoadStatus,
  NO_ANCHOR_STATE_LABELS,
} from "../../../shared/components/comments/comments-pane-model";
import { useCommentsPaneDrafts } from "../../../shared/components/comments/use-comments-pane-drafts";
import { renderOrgMentionPaneComposer } from "../org-mention-composer";

const ADA = {
  active: true,
  avatarUrl: null,
  email: "ada@example.com",
  firstName: "Ada",
  id: "u-ada",
  lastName: "Lovelace",
};
const OTHER_ADA = { ...ADA, email: "ada2@example.com", id: "u-ada-2" };

vi.mock("../../hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [ADA, OTHER_ADA] }),
}));

const BODY = "@Ada Lovelace @Ada Lovelace";
const STORED_RANGES: MentionRange[] = [
  { userId: ADA.id, start: 0, end: 13 },
  { userId: OTHER_ADA.id, start: 14, end: 27 },
];
const COMMENT = makeComment({
  body: BODY,
  mentionRanges: STORED_RANGES,
  mentions: [ADA.id, OTHER_ADA.id],
  threadId: "thread-1",
});
const THREAD = makeThread({ comments: [COMMENT], id: "thread-1" });

function Host({ onEdit }: Pick<CommentsPaneCallbacks, "onEdit">) {
  const { drafts, onDraftChange } = useCommentsPaneDrafts("artifact-1");
  return (
    <CommentsPaneContent
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      capabilities={FULL_CAPABILITIES}
      drafts={drafts}
      loadState={{ status: CommentsPaneLoadStatus.Ready }}
      onDraftChange={onDraftChange}
      onEdit={onEdit}
      renderComposer={renderOrgMentionPaneComposer}
      threads={[THREAD]}
    />
  );
}

describe("renderOrgMentionPaneComposer mention positions (PLN-2257 T-4.3)", () => {
  it("seeds an edit from the comment's stored positions, so two same-named members both stay mentioned", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn(() => Promise.resolve());
    render(<Host onEdit={onEdit} />);

    await user.click(screen.getByRole("button", { name: "Edit comment" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onEdit).toHaveBeenCalledExactlyOnceWith(COMMENT.id, {
        body: BODY,
        expectedRevision: COMMENT.revision,
        mentionRanges: STORED_RANGES,
        mentions: [ADA.id, OTHER_ADA.id],
      })
    );
  });
});
