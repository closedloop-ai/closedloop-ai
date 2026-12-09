import {
  COMMENT_BUTTON_NAME_RE,
  sayItem,
  selectRenderedText,
} from "@repo/app/shared/components/session-trace/__tests__/trace-test-helpers";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SessionDetailTrace } from "../session-detail-trace";

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({
    data: [
      {
        active: true,
        avatarUrl: null,
        email: "ada@example.com",
        firstName: "Ada",
        id: "u-ada",
        lastName: "Lovelace",
      },
    ],
  }),
}));

describe("SessionTrace mention positions (PLN-2257 T-4.5)", () => {
  it("threads a picked mention's position through the new-thread draft", async () => {
    const user = userEvent.setup();
    const onSubmitTraceComment = vi.fn();
    const { container } = render(
      <SessionDetailTrace
        items={[sayItem(3, "Select this exact passage for review.")]}
        onSubmitTraceComment={onSubmitTraceComment}
      />
    );

    selectRenderedText(container, "exact passage");
    fireEvent.mouseUp(container.querySelector(".st") as HTMLElement);
    await user.click(
      screen.getByRole("button", { name: COMMENT_BUTTON_NAME_RE })
    );
    await user.type(
      screen.getByPlaceholderText("Comment on this passage..."),
      "cc @ad"
    );
    await user.click(await screen.findByText("Ada Lovelace"));
    await user.click(screen.getByRole("button", { name: "Comment" }));

    expect(onSubmitTraceComment).toHaveBeenCalledExactlyOnceWith({
      anchor: expect.objectContaining({
        row: 3,
        selectedText: "exact passage",
      }),
      body: "cc @Ada Lovelace",
      mentions: ["u-ada"],
      mentionRanges: [{ userId: "u-ada", start: 3, end: 16 }],
    });
  });
});
