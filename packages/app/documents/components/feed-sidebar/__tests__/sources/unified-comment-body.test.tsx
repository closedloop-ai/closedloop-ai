import type { CommentDto } from "@repo/api/src/types/comment-thread-dto";
import { useCommentMentionBody } from "@repo/app/documents/components/feed-sidebar/sources/unified-comment-body";
import { makeComment } from "@repo/app/shared/components/comments/comments-pane.fixtures";
import type { MentionUser } from "@repo/app/shared/lib/mentions";
import { render, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  members: undefined as readonly MentionUser[] | undefined,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: mocks.members }),
}));

const GRACE_ONE: MentionUser = {
  id: "user-grace-1",
  firstName: "Grace",
  lastName: "Hopper",
  email: "grace.one@example.com",
  active: true,
};
const GRACE_TWO: MentionUser = {
  ...GRACE_ONE,
  id: "user-grace-2",
  email: "grace.two@example.com",
};

beforeEach(() => {
  mocks.members = [GRACE_ONE, GRACE_TWO];
});

function renderCommentBody(comment: CommentDto) {
  const { result } = renderHook(() => useCommentMentionBody());
  const renderBody = result.current;
  if (!renderBody) {
    throw new Error("expected the members read to have landed");
  }
  const { container } = render(<div>{renderBody(comment.body, comment)}</div>);
  return [...container.querySelectorAll(".lb-mention")].map(
    (chip) => chip.textContent
  );
}

describe("useCommentMentionBody (PLN-2257 T-5.1)", () => {
  it("spells a positioned mention as the body does, not by the members read", () => {
    const chips = renderCommentBody(
      makeComment({
        body: "cc @Grace H.",
        mentions: [GRACE_ONE.id],
        mentionRanges: [{ userId: GRACE_ONE.id, start: 3, end: 12 }],
      })
    );

    expect(chips).toEqual(["@Grace H."]);
  });

  it("matches a comment with no served positions by name, as before", () => {
    const chips = renderCommentBody(
      makeComment({
        body: "cc @Grace Hopper and @Grace H.",
        mentions: [GRACE_ONE.id],
      })
    );

    expect(chips).toEqual(["@Grace Hopper"]);
  });
});
