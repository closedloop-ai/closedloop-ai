import { PrCommentAuthorKind } from "@repo/api/src/types/branch-view";
import { avatarImageMockModule } from "@repo/app/test/mocks/avatar-image";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/avatar", (importOriginal) =>
  avatarImageMockModule(importOriginal)
);

import { CommentAvatar } from "../comment-avatar";

const AUTHOR_NAME = "Dana Reed";
const AUTHOR_INITIALS = "D";
const AUTHOR_AVATAR_URL = "https://example.test/dana.png";

describe("CommentAvatar name announcement (ISS-7441)", () => {
  it("renders the photo but gives it no accessible name", () => {
    const { container } = render(
      <CommentAvatar author={AUTHOR_NAME} authorAvatar={AUTHOR_AVATAR_URL} />
    );

    const photo = container.querySelector("img");
    expect(photo).not.toBeNull();
    expect(photo).toHaveAttribute("src", AUTHOR_AVATAR_URL);

    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByRole("img", { name: AUTHOR_NAME })).toBeNull();
  });

  it("states nothing but the initials, so the caller owns the name", () => {
    render(
      <CommentAvatar author={AUTHOR_NAME} authorAvatar={AUTHOR_AVATAR_URL} />
    );

    expect(screen.queryByText(AUTHOR_NAME)).toBeNull();
    expect(screen.getByText(AUTHOR_INITIALS)).toBeInTheDocument();
  });

  it("leaves the bot branch, which has always been silent, unchanged", () => {
    const { container } = render(
      <CommentAvatar
        author={AUTHOR_NAME}
        authorAvatar={AUTHOR_AVATAR_URL}
        authorKind={PrCommentAuthorKind.Bot}
      />
    );

    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByText(AUTHOR_NAME)).toBeNull();
  });
});
