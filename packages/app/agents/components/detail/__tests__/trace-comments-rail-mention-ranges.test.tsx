import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import type { TraceCommentItem } from "@repo/app/shared/components/session-trace/trace-comments";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TraceCommentsRail } from "../trace-comments-rail";
import { makeTraceComment } from "./trace-comments-test-helpers";

const ADA = {
  active: true,
  avatarUrl: null,
  email: "ada@example.com",
  firstName: "Ada",
  id: "u-ada",
  lastName: "Lovelace",
};
const OTHER_ADA = { ...ADA, email: "ada2@example.com", id: "u-ada-2" };

const BODY = "@Ada Lovelace @Ada Lovelace";
const STORED_RANGES: MentionRange[] = [
  { userId: ADA.id, start: 0, end: 13 },
  { userId: OTHER_ADA.id, start: 14, end: 27 },
];

const mockUseOrganizationUsers = vi.fn();
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => mockUseOrganizationUsers(),
}));

beforeEach(() => {
  mockUseOrganizationUsers.mockReturnValue({ data: [ADA, OTHER_ADA] });
});

function railComment(
  overrides: Partial<TraceCommentItem> = {}
): TraceCommentItem {
  return {
    ...makeTraceComment(BODY),
    createdAtLabel: "Just now",
    mentions: [ADA.id, OTHER_ADA.id],
    replies: [],
    ...overrides,
  };
}

describe("TraceCommentsRail mention positions (PLN-2257 T-4.5)", () => {
  it("seeds an edit from the stored positions, so two same-named members both stay mentioned", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <TraceCommentsRail
        comments={[railComment({ mentionRanges: STORED_RANGES })]}
        onJump={vi.fn()}
        onUpdate={onUpdate}
      />
    );

    await user.click(screen.getByRole("button", { name: "Edit trace note" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onUpdate).toHaveBeenCalledExactlyOnceWith("comment-1", {
      body: BODY,
      mentions: [ADA.id, OTHER_ADA.id],
      mentionRanges: STORED_RANGES,
    });
  });

  it("sends a picked reply mention's position", async () => {
    const user = userEvent.setup();
    const onReply = vi.fn();
    mockUseOrganizationUsers.mockReturnValue({ data: [ADA] });
    render(
      <TraceCommentsRail
        comments={[railComment({ body: "note", mentions: [] })]}
        onJump={vi.fn()}
        onReply={onReply}
      />
    );

    await user.click(
      screen.getByRole("button", { name: "Reply to trace note" })
    );
    await user.type(
      screen.getByRole("textbox", { name: "Reply..." }),
      "cc @ad"
    );
    await user.click(await screen.findByText("Ada Lovelace"));
    await user.click(screen.getByRole("button", { name: "Reply" }));

    expect(onReply).toHaveBeenCalledExactlyOnceWith("comment-1", {
      body: "cc @Ada Lovelace",
      mentions: [ADA.id],
      mentionRanges: [{ userId: ADA.id, start: 3, end: 16 }],
    });
  });
});
