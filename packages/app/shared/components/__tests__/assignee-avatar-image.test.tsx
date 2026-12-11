import { TEST_USER } from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { avatarImageMockModule } from "@repo/app/test/mocks/avatar-image";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/avatar", (importOriginal) =>
  avatarImageMockModule(importOriginal)
);

import { AssigneeAvatar } from "@repo/app/shared/components/assignee-avatar";

const CLERK_AVATAR_URL = "https://img.clerk.com/ada-avatar.png";

describe("AssigneeAvatar image wiring", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes the assigned user's Clerk photo through the shared avatar", () => {
    const { container } = render(
      <AssigneeAvatar
        assignee={{ ...TEST_USER, avatarUrl: CLERK_AVATAR_URL }}
      />
    );

    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      CLERK_AVATAR_URL
    );
    expect(screen.getByRole("link", { name: "Ada Lovelace" })).toBeVisible();
  });

  it("opens the assignee tooltip when the unlinked avatar takes focus", async () => {
    const { container } = render(
      <AssigneeAvatar assignee={TEST_USER} disableLink />
    );
    const trigger = container.querySelector('[data-slot="avatar"]');
    expect(trigger).not.toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.focusIn(trigger as HTMLElement);

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Ada Lovelace"
    );
  });

  it("opens the assignee tooltip when the avatar's link takes keyboard focus", async () => {
    render(<AssigneeAvatar assignee={TEST_USER} />);
    const link = screen.getByRole("link", { name: "Ada Lovelace" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => {
      link.focus();
    });

    expect(link).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Ada Lovelace"
    );
  });

  it("opens exactly one tooltip when the linked avatar is hovered", () => {
    vi.useFakeTimers();
    const { container } = render(<AssigneeAvatar assignee={TEST_USER} />);
    const avatar = container.querySelector('[data-slot="avatar"]');
    expect(avatar).not.toBeNull();

    fireEvent.pointerMove(avatar as HTMLElement, { pointerType: "mouse" });
    act(() => {
      vi.runOnlyPendingTimers();
    });

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
  });
});
