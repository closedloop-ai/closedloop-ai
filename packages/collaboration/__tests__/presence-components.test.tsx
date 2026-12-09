// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InlinePresence, Presence } from "../client/presence";
import { ANONYMOUS_USER_NAME } from "../shared/presence-utils";

const { mockUseDocSyncPeers } = vi.hoisted(() => ({
  mockUseDocSyncPeers: vi.fn(),
}));

vi.mock("../client/doc-sync-peers", () => ({
  useDocSyncPeers: mockUseDocSyncPeers,
}));

vi.mock("@repo/design-system/components/ui/avatar", () => ({
  Avatar: ({ children, ...props }: ComponentProps<"div">) => (
    <div data-testid="avatar" {...props}>
      {children}
    </div>
  ),
  AvatarFallback: ({ children, ...props }: ComponentProps<"span">) => (
    <span data-testid="avatar-fallback" {...props}>
      {children}
    </span>
  ),
  AvatarImage: ({ alt, src }: { alt: string; src?: string }) =>
    src ? (
      <span data-alt={alt} data-src={src} data-testid="avatar-image" />
    ) : null,
  AvatarStatus: () => null,
  avatarInitial: (text: string | null | undefined, fallback = "") => {
    const first = Array.from((text ?? "").trim())[0];
    return first ? first.toUpperCase() : fallback;
  },
}));

vi.mock("@repo/design-system/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <span data-testid="tooltip-content">{children}</span>
  ),
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@repo/design-system/lib/utils", () => ({
  cn: (...values: (string | false | null | undefined)[]) =>
    values.filter(Boolean).join(" "),
}));

describe.each([
  ["Presence", Presence],
  ["InlinePresence", InlinePresence],
] as const)("%s", (_name, PresenceComponent) => {
  beforeEach(() => {
    mockUseDocSyncPeers.mockReset();
  });

  it("reads awareness peers, filtering read-only ones", () => {
    mockUseDocSyncPeers.mockReturnValue({
      others: [
        makeOther(2, { color: "blue", name: "Grace Hopper" }),
        makeOther(3, { color: "gray", name: "Historical Reader" }, true),
      ],
      self: { info: { color: "purple", name: "Ada Lovelace" } },
    });

    render(<PresenceComponent />);

    expect(screen.getAllByTestId("avatar")).toHaveLength(2);
    expect(screen.getByText("G")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.queryByText("H")).not.toBeInTheDocument();
  });

  it("renders nothing when there are no live collaborators", () => {
    peers([makeOther(1, { name: "Read Only", color: "gray" }, true)]);

    const { container } = render(<PresenceComponent />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders the current user and the three live collaborators before the overflow count", () => {
    peers(
      [
        makeOther(1, { color: "red", name: "Ada Lovelace" }),
        makeOther(2, { color: "blue", name: "Jane" }),
        makeOther(3, { color: "green", name: "?" }),
        makeOther(4, { avatar: "hidden.png", color: "orange", name: "Hidden" }),
        makeOther(5, { color: "gray", name: "Read Only" }, true),
      ],
      { info: { avatar: "self.png", color: "purple", name: "" } }
    );

    render(<PresenceComponent />);

    expect(screen.getAllByTestId("avatar")).toHaveLength(4);
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("Y")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByText("J")).toBeInTheDocument();
    expect(screen.getAllByText("?").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: "You" })).toBeInTheDocument();
    expect(screen.queryByText("H")).toBeNull();
    expect(screen.getByRole("img", { name: "Hidden" })).toHaveTextContent("+1");
  });

  it("names a fallback-initial peer and lists the peers the overflow hides", () => {
    peers([
      makeOther(1, { color: "red", name: "Ada Lovelace" }),
      makeOther(2, { color: "blue", name: "Jane" }),
      makeOther(3, { color: "green", name: "Grace Hopper" }),
      makeOther(4, { color: "orange", name: "Hidden One" }),
      makeOther(5, { color: "gray", name: "" }),
    ]);

    render(<PresenceComponent />);

    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveTextContent(
      "A"
    );
    const overflow = screen.getByRole("img", {
      name: `Hidden One, ${ANONYMOUS_USER_NAME}`,
    });
    expect(overflow).toHaveTextContent("+2");
    expect(overflow.nextElementSibling).toHaveTextContent(
      `Hidden One, ${ANONYMOUS_USER_NAME}`
    );
  });

  it("uses the anonymous fallback and omits current-user and overflow UI", () => {
    peers([
      makeOther(1, { color: "red", name: "" }),
      makeOther(2, {
        avatar: "grace.png",
        color: "blue",
        name: "Grace Hopper",
      }),
    ]);

    render(<PresenceComponent />);

    expect(screen.getAllByTestId("avatar")).toHaveLength(2);
    expect(screen.getByText("A")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Grace Hopper" })).toBeVisible();
    expect(screen.queryByText(plusPrefixPattern)).not.toBeInTheDocument();
  });
});

function peers(
  others: ReturnType<typeof makeOther>[],
  self: { info: { avatar?: string; color: string; name: string } } | null = null
) {
  mockUseDocSyncPeers.mockReturnValue({ others, self });
}

function makeOther(
  connectionId: number,
  info: { avatar?: string; color: string; name: string },
  readOnly = false
) {
  return {
    connectionId,
    info,
    presence: { cursor: null, readOnly, selection: null },
  };
}

const plusPrefixPattern = /^\+/;
