import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InboxBadge } from "../inbox-badge";

const mockUseInboxUnreadCount = vi.fn();
const mockUseInboxFreshness = vi.fn();

vi.mock("@repo/app/inbox/hooks/use-inbox-freshness", () => ({
  useInboxFreshness: () => mockUseInboxFreshness(),
}));

vi.mock("@repo/app/inbox/hooks/use-inbox-unread-count", () => ({
  useInboxUnreadCount: () => mockUseInboxUnreadCount(),
}));

beforeEach(() => {
  mockUseInboxFreshness.mockClear();
});

describe("InboxBadge", () => {
  it("shows the first-party unread count", () => {
    mockUseInboxUnreadCount.mockReturnValue({ data: 7 });

    render(<InboxBadge />);

    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("keeps the count live from the sidebar, which is mounted on every route", () => {
    mockUseInboxUnreadCount.mockReturnValue({ data: 3 });

    render(<InboxBadge />);

    expect(mockUseInboxFreshness).toHaveBeenCalledTimes(1);
  });

  it("renders nothing while the count is unknown or zero", () => {
    mockUseInboxUnreadCount.mockReturnValue({ data: undefined });
    const { container, rerender } = render(<InboxBadge />);
    expect(container).toBeEmptyDOMElement();
    mockUseInboxUnreadCount.mockReturnValue({ data: 0 });
    rerender(<InboxBadge />);
    expect(container).toBeEmptyDOMElement();
  });
});
