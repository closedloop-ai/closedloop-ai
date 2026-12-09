import {
  type CollectionCapabilities,
  CommentPolicyKey,
} from "@repo/api/src/types/comment-capabilities";
import {
  type CommentReactionDto,
  CommentReactionEmoji,
} from "@repo/api/src/types/comment-thread-dto";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ADD_REACTION_LABEL,
  reactionDescription,
} from "../comment-control-labels";
import {
  capabilitiesFor,
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../comments-pane.fixtures";
import {
  type CommentsPaneDrafts,
  editDraftKey,
  NO_ANCHOR_STATE_LABELS,
} from "../comments-pane-model";
import { CommentsPaneThreadCard } from "../comments-pane-thread-card";

const THREAD_ID = "thread-1";
const COMMENT_ID = "comment-root";

function renderCard({
  capabilities = capabilitiesFor(CommentPolicyKey.NativeDocument),
  drafts = {},
  reactions,
}: {
  drafts?: CommentsPaneDrafts;
  capabilities?: CollectionCapabilities;
  reactions: CommentReactionDto[];
}) {
  const onToggleReaction = vi.fn();
  const onSelectThread = vi.fn();
  render(
    <CommentsPaneThreadCard
      anchorActive={false}
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      callbacks={{
        onDraftChange: vi.fn(),
        onEdit: vi.fn(),
        onSelectThread,
        onToggleReaction,
      }}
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
            body: "Root",
            id: COMMENT_ID,
            reactions,
            threadId: THREAD_ID,
          }),
        ],
        id: THREAD_ID,
      })}
    />
  );
  return { onSelectThread, onToggleReaction };
}

describe("CommentsPaneThreadCard reactions (PLN-2187 T-6.8)", () => {
  it("names a reaction with its count, presses the viewer's own, and toggles it off without selecting the thread", () => {
    const { onSelectThread, onToggleReaction } = renderCard({
      reactions: [
        {
          emoji: CommentReactionEmoji.ThumbsUp,
          userIds: ["me", "sam"],
          viewerReacted: true,
        },
        {
          emoji: CommentReactionEmoji.Eyes,
          userIds: ["sam"],
          viewerReacted: false,
        },
      ],
    });

    const mine = screen.getByRole("button", {
      name: reactionDescription(CommentReactionEmoji.ThumbsUp, 2),
    });
    expect(mine).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", {
        name: reactionDescription(CommentReactionEmoji.Eyes, 1),
      })
    ).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(mine);

    expect(onToggleReaction).toHaveBeenCalledWith({
      commentId: COMMENT_ID,
      emoji: CommentReactionEmoji.ThumbsUp,
      reacted: true,
    });
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("shows only the edit composer while the comment is edited, as Liveblocks does", () => {
    renderCard({
      drafts: { [editDraftKey(COMMENT_ID)]: { body: "Root", baseRevision: 1 } },
      reactions: [
        {
          emoji: CommentReactionEmoji.ThumbsUp,
          userIds: ["sam"],
          viewerReacted: false,
        },
      ],
    });

    expect(
      screen.getByRole("textbox", { name: "Edit comment" })
    ).toBeInTheDocument();
    expect(
      screen.queryByText(CommentReactionEmoji.ThumbsUp)
    ).not.toBeInTheDocument();
  });

  it("shows no reaction tooltip while the host cannot name anyone", () => {
    renderCard({
      reactions: [
        {
          emoji: CommentReactionEmoji.ThumbsUp,
          userIds: ["sam"],
          viewerReacted: false,
        },
      ],
    });

    fireEvent.focus(
      screen.getByRole("button", {
        name: reactionDescription(CommentReactionEmoji.ThumbsUp, 1),
      })
    );

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("adds one of the eight reactions from the picker", () => {
    const { onSelectThread, onToggleReaction } = renderCard({ reactions: [] });
    const trigger = screen.getByRole("button", { name: ADD_REACTION_LABEL });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    for (const emoji of Object.values(CommentReactionEmoji)) {
      expect(screen.getByRole("button", { name: emoji })).toBeInTheDocument();
    }
    fireEvent.click(
      screen.getByRole("button", { name: CommentReactionEmoji.Hooray })
    );

    expect(onToggleReaction).toHaveBeenCalledWith({
      commentId: COMMENT_ID,
      emoji: CommentReactionEmoji.Hooray,
      reacted: false,
    });
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("shows reactions without any control where the collection does not grant React", () => {
    renderCard({
      capabilities: FULL_CAPABILITIES,
      reactions: [
        {
          emoji: CommentReactionEmoji.Rocket,
          userIds: ["sam"],
          viewerReacted: false,
        },
      ],
    });

    expect(screen.getByText(CommentReactionEmoji.Rocket)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: reactionDescription(CommentReactionEmoji.Rocket, 1),
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ADD_REACTION_LABEL })
    ).not.toBeInTheDocument();
  });

  it("leaves a synced reaction outside the eight without a toggle the server would refuse", () => {
    const synced = "\u{1F64F}";
    renderCard({
      reactions: [{ emoji: synced, userIds: ["sam"], viewerReacted: false }],
    });

    expect(screen.getByText(synced)).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("1")).not.toHaveAttribute("aria-hidden");
    expect(
      screen.queryByRole("button", { name: reactionDescription(synced, 1) })
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: ADD_REACTION_LABEL })
    ).toHaveLength(2);
  });
});
