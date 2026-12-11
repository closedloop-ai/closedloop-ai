import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../comments-pane.fixtures";
import { NO_ANCHOR_STATE_LABELS } from "../comments-pane-model";
import { CommentsPaneThreadCard } from "../comments-pane-thread-card";

describe("CommentsPaneThreadCard layout", () => {
  it.each([
    ["root", "Resolve comment", "Jordan Lee", "root body"],
    ["reply", "Delete reply", "Sam Chen", "reply body"],
  ])(
    "puts the %s comment's controls on its author line, apart from its body",
    (_label, action, author, body) => {
      renderCard();
      const controls = screen
        .getByRole("button", { name: action })
        .closest("[data-comment-control]");
      const authorLine = controls?.parentElement;

      expect(authorLine).toHaveTextContent(author);
      expect(authorLine).not.toHaveTextContent(body);
    }
  );

  it.each([
    ["root", "Resolve comment", "size-7"],
    ["reply", "Delete reply", "size-6"],
  ])(
    "wraps the %s comment's controls above its avatar and author when narrow",
    (_label, action, avatarSize) => {
      renderCard();
      const controls = screen
        .getByRole("button", { name: action })
        .closest("[data-comment-control]");
      const authorLine = controls?.parentElement;
      const author = authorLine?.firstElementChild;

      expect(authorLine).toHaveClass("flex-wrap-reverse", "items-end");
      expect(authorLine?.lastElementChild).toBe(controls);
      expect(controls).toHaveClass("ml-auto", "-my-1.5");
      expect(author).toHaveClass(
        "basis-32",
        "flex-1",
        "min-w-0",
        "items-center"
      );
      expect(author?.firstElementChild).toHaveClass(avatarSize);
    }
  );

  it.each([
    ["root", "root body", "gap-2"],
    ["reply", "reply body", "gap-1"],
  ])(
    "keeps the %s comment's body, files and reactions spaced under the author",
    (_label, body, gap) => {
      renderCard();
      const inset = screen.getByText(body).closest("[class*='pl-']");

      expect(inset).toHaveClass("flex", "flex-col", gap);
    }
  );
});

function renderCard() {
  render(
    <CommentsPaneThreadCard
      anchorActive={false}
      anchorStateLabels={NO_ANCHOR_STATE_LABELS}
      callbacks={{
        onDelete: vi.fn(),
        onDraftChange: vi.fn(),
        onEdit: vi.fn(),
        onResolve: vi.fn(),
      }}
      capabilities={FULL_CAPABILITIES}
      drafts={{}}
      formatTimestamp={(iso) => iso}
      isPending={() => false}
      revealable={false}
      selected={false}
      submit={vi.fn()}
      thread={makeThread({
        comments: [
          makeComment({ body: "root body", threadId: "t1" }),
          makeComment({
            author: { avatarUrl: null, id: "u2", name: "Sam Chen" },
            body: "reply body",
            threadId: "t1",
          }),
        ],
        id: "t1",
      })}
    />
  );
}
