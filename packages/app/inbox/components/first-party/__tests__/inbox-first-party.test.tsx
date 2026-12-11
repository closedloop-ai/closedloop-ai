// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import { NotificationType } from "@repo/api/src/types/notification";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tagChipClassName } from "../../../../shared/components/tag-chip";
import { SWIPE_COMMIT_PX } from "../../../hooks/use-swipe-to-delete";
import { INBOX_COPY } from "../../../lib/inbox-copy";
import type { InboxRowViewModel } from "../../../lib/inbox-row-view-model";
import { InboxListPane, type InboxListPaneProps } from "../inbox-list-pane";
import { InboxListStatus } from "../inbox-read-status";

vi.mock("../../../hooks/use-comment-code-excerpt", () => ({
  useCommentCodeExcerpt: () => ({ data: undefined }),
}));

vi.mock("../../../../users/components/org-mention-composer", () => ({
  OrgMentionComposer: ({ ariaLabel }: { ariaLabel?: string }) => (
    <textarea aria-label={ariaLabel} />
  ),
}));

const MENTIONED_NAME = /Mention/;
const PADDING_OR_BORDER_CLASS = /(^|\s)(p[xytblrse]?-|border)/;

function row(over: Partial<InboxRowViewModel> = {}): InboxRowViewModel {
  return {
    id: "n1",
    noLongerAccessible: false,
    type: NotificationType.Mention,
    reasonLabel: "Mention",
    actorName: "Ada",
    artifactTitle: "Spec",
    projectName: "Alpha",
    snippet: "hello",
    unread: true,
    readThroughAt: null,
    archived: false,
    bookmarked: false,
    createdAt: "2026-11-11T00:00:00.000Z",
    lastActivityAt: "2026-11-11T00:00:00.000Z",
    artifactSlug: "DOC-1",
    replyCount: 2,
    threadResolved: false,
    artifactId: "a1",
    artifactType: ArtifactType.Document,
    projectRoute: null,
    threadId: "t1",
    ...over,
  };
}

function paneProps(over: Partial<InboxListPaneProps> = {}): InboxListPaneProps {
  return {
    status: InboxListStatus.Ready,
    rows: [row()],
    copy: INBOX_COPY,
    filtered: false,
    selectedId: null,
    hasMore: false,
    fetchingMore: false,
    onFetchMore: vi.fn(),
    onClearFilters: vi.fn(),
    onSelect: vi.fn(),
    onArchive: vi.fn(),
    onResolve: vi.fn(),
    onMarkUnread: vi.fn(),
    onBookmark: vi.fn(),
    onDelete: vi.fn(),
    ...over,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("InboxListPane", () => {
  it("names the snippet's author when their avatar is hovered", () => {
    vi.useFakeTimers();
    render(<InboxListPane {...paneProps()} />);
    const avatar = document.querySelector('[data-slot="avatar"]');
    if (!avatar) {
      throw new Error("no snippet avatar rendered");
    }

    hoverAvatar(avatar);

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Ada");
  });

  it("never words an unavailable read as an empty inbox", () => {
    render(
      <InboxListPane
        {...paneProps({ status: InboxListStatus.Unavailable, rows: [] })}
      />
    );
    expect(screen.getByText(INBOX_COPY.states.unavailableTitle)).toBeTruthy();
    expect(screen.queryByText(INBOX_COPY.states.emptyTitle)).toBeNull();
  });

  it("says nothing until loaded, then says empty only behind a ready read", () => {
    const { rerender } = render(
      <InboxListPane
        {...paneProps({ status: InboxListStatus.Loading, rows: [] })}
      />
    );
    expect(screen.queryByText(INBOX_COPY.states.emptyTitle)).toBeNull();
    rerender(<InboxListPane {...paneProps({ rows: [] })} />);
    expect(screen.getByText(INBOX_COPY.states.emptyTitle)).toBeTruthy();
  });

  it("words a filtered-empty page as no matches, not as inbox zero, and clears the filters", async () => {
    const props = paneProps({ rows: [], filtered: true });
    render(<InboxListPane {...props} />);
    expect(screen.queryByText(INBOX_COPY.states.emptyTitle)).toBeNull();
    expect(screen.getByText(INBOX_COPY.states.emptyFilterResult)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.states.clearFilters })
    );
    expect(props.onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("marks unread rows and routes row actions to the row", async () => {
    const props = paneProps();
    render(<InboxListPane {...props} />);
    const article = document.querySelector('[data-notification-id="n1"]');
    expect(article?.getAttribute("data-unread")).toBe("true");
    await userEvent.click(
      within(article as HTMLElement).getByLabelText(INBOX_COPY.actions.archive)
    );
    expect(props.onArchive).toHaveBeenCalledWith(
      expect.objectContaining({ id: "n1" })
    );
    await userEvent.click(
      within(article as HTMLElement).getByRole("button", {
        name: MENTIONED_NAME,
      })
    );
    expect(props.onSelect).toHaveBeenCalledTimes(1);
  });

  it("requests the next page only when scrolled near the end and one is available", () => {
    const props = paneProps({ hasMore: true });
    render(<InboxListPane {...props} />);
    const scroll = screen.getByTestId("inbox-list-scroll");
    Object.defineProperty(scroll, "scrollHeight", {
      value: 2000,
      configurable: true,
    });
    Object.defineProperty(scroll, "clientHeight", {
      value: 500,
      configurable: true,
    });
    scroll.scrollTop = 0;
    scroll.dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(props.onFetchMore).not.toHaveBeenCalled();
    scroll.scrollTop = 1400;
    scroll.dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(props.onFetchMore).toHaveBeenCalledTimes(1);
  });
});

describe("InboxListPane flat list", () => {
  it("gives every row its own artifact line, with no group headers", () => {
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", artifactId: "a", artifactTitle: "Gamma" }),
            row({ id: "n2", artifactId: "a", artifactTitle: "Gamma" }),
          ],
        })}
      />
    );

    expect(screen.getAllByText("Gamma")).toHaveLength(2);
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });
});

const threadHooks = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("../../../hooks/use-inbox-thread", () => ({
  useInboxThread: () => ({
    thread: { data: threadHooks.data },
    reply: { mutate: vi.fn() },
    resolve: { mutate: vi.fn() },
    reopen: { mutate: vi.fn() },
  }),
}));
vi.mock("../../../hooks/use-artifact-subscription", () => ({
  useUnsubscribeThread: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: { id: "viewer" } }),
}));

describe("InboxListPane expanded row", () => {
  const loadThread = (comments: string[]) => {
    threadHooks.data = {
      id: "t1",
      status: "OPEN",
      permissions: { canResolve: true, canReopen: true },
      comments: comments.map((body, index) => ({
        id: `c${index}`,
        author: { id: "u", name: `Person ${index}`, avatarUrl: null },
        body,
        mentions: [],
        permissions: { canEdit: false, canDelete: false },
        createdAt: "2026-11-11T00:00:00.000Z",
      })),
    };
  };
  const expanded = (ids: string[]) => ({
    expandedIds: new Set(ids),
    usersById: new Map(),
  });

  it("states the latest comment once: the thread replaces the collapsed snippet", () => {
    loadThread(["the first words", "the latest words"]);
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", threadId: "t1", snippet: "the latest words" }),
          ],
          selectedId: "n1",
          ...expanded(["n1"]),
        })}
      />
    );

    expect(screen.getAllByText("the latest words")).toHaveLength(1);
    expect(screen.getByText("the first words")).toBeTruthy();
  });

  it("offers Resolve, Mark unread, Bookmark and Archive in that order, and no Delete button", async () => {
    const onResolve = vi.fn();
    render(
      <InboxListPane
        {...paneProps({ rows: [row()], onDelete: vi.fn(), onResolve })}
      />
    );

    const names = within(screen.getByRole("article"))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"))
      .filter((name): name is string => name !== null);
    expect(names).toEqual([
      INBOX_COPY.actions.resolve,
      INBOX_COPY.actions.markUnread,
      INBOX_COPY.actions.bookmark,
      INBOX_COPY.actions.archive,
    ]);

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.resolve })
    );
    expect(onResolve).toHaveBeenCalledWith(
      expect.objectContaining({ id: "n1" })
    );
  });

  it("names each toolbar button in a tooltip on hover", async () => {
    render(<InboxListPane {...paneProps({ rows: [row()] })} />);

    await userEvent.hover(
      screen.getByRole("button", { name: INBOX_COPY.actions.resolve })
    );

    expect(
      (await screen.findAllByText(INBOX_COPY.actions.resolve)).some(
        (node) => node.getAttribute("data-slot") === "tooltip-content"
      )
    ).toBe(true);
  });

  it("centers the hover toolbar vertically in the row, whatever its height", () => {
    render(<InboxListPane {...paneProps({ rows: [row()] })} />);

    const toolbar = screen.getByRole("button", {
      name: INBOX_COPY.actions.archive,
    }).parentElement as HTMLElement;
    expect(toolbar.className).toContain("top-1/2");
    expect(toolbar.className).toContain("-translate-y-1/2");
    expect(toolbar.className).not.toContain("bottom-");
  });

  it("has no swipe surface when no delete is offered", () => {
    render(
      <InboxListPane {...paneProps({ rows: [row()], onDelete: undefined })} />
    );

    expect(screen.queryByTestId("inbox-row-swipe-surface")).toBeNull();
  });

  describe("swiping a row", () => {
    const swipe = async (distance: number) => {
      const surface = screen.getByTestId("inbox-row-swipe-surface");
      await userEvent.pointer([
        {
          keys: "[MouseLeft>]",
          target: surface,
          coords: { clientX: 300, clientY: 20 },
        },
        { coords: { clientX: 300 - distance, clientY: 22 } },
        {
          keys: "[/MouseLeft]",
          coords: { clientX: 300 - distance, clientY: 22 },
        },
      ]);
    };

    it("draws no delete backdrop on a row at rest, so a see-through row background stays clean", () => {
      render(<InboxListPane {...paneProps({ rows: [row()] })} />);

      const backdrop = screen.getByTestId("inbox-row-swipe-surface")
        .previousElementSibling as HTMLElement;
      expect(backdrop.style.width).toBe("0px");
      expect(backdrop.className).not.toMatch(PADDING_OR_BORDER_CLASS);
    });

    it("deletes the row when it is swiped left past the threshold, without opening it", async () => {
      const onDelete = vi.fn();
      const onSelect = vi.fn();
      render(
        <InboxListPane {...paneProps({ rows: [row()], onDelete, onSelect })} />
      );

      await swipe(SWIPE_COMMIT_PX + 20);

      expect(onDelete).toHaveBeenCalledWith(
        expect.objectContaining({ id: "n1" })
      );
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("does not slide, or delete on a later click, after a press that was released off the row", async () => {
      const onDelete = vi.fn();
      render(<InboxListPane {...paneProps({ rows: [row()], onDelete })} />);
      const surface = screen.getByTestId("inbox-row-swipe-surface");

      fireEvent.pointerDown(surface, {
        button: 0,
        buttons: 1,
        clientX: 300,
        clientY: 20,
        pointerType: "mouse",
      });
      fireEvent.pointerMove(surface, {
        buttons: 0,
        clientX: 100,
        clientY: 22,
        pointerType: "mouse",
      });

      expect(surface.style.transform).toBe("translateX(0px)");
      await userEvent.click(surface);
      expect(onDelete).not.toHaveBeenCalled();
    });

    it("springs back, deleting nothing, when the swipe is too short", async () => {
      const onDelete = vi.fn();
      render(<InboxListPane {...paneProps({ rows: [row()], onDelete })} />);

      await swipe(SWIPE_COMMIT_PX - 40);

      expect(onDelete).not.toHaveBeenCalled();
    });

    it("ignores a swipe to the right", async () => {
      const onDelete = vi.fn();
      render(<InboxListPane {...paneProps({ rows: [row()], onDelete })} />);

      await swipe(-(SWIPE_COMMIT_PX + 40));

      expect(onDelete).not.toHaveBeenCalled();
    });
  });

  it("fills a read row with surface 1 and gives neither row an accent edge", () => {
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", unread: true }),
            row({ id: "n2", unread: false }),
          ],
        })}
      />
    );

    const cards = screen.getAllByRole("article");
    expect(cards[0].className).not.toContain("border-l-");
    expect(cards[1].className).not.toContain("border-l-");
    expect(cards[1].className).toContain("bg-surface-1");
    expect(cards[0].className).not.toContain("bg-surface-1");
  });

  it("colors the reason tag by notification type, without a border", () => {
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({
              id: "n1",
              type: NotificationType.Mention,
              reasonLabel: "Mention",
            }),
            row({
              id: "n2",
              type: NotificationType.ReviewRequest,
              reasonLabel: "Review request",
            }),
            row({
              id: "n3",
              type: NotificationType.ThreadReply,
              reasonLabel: "Thread reply",
              replyCount: 2,
            }),
            row({
              id: "n4",
              type: NotificationType.SubscribedArtifactComment,
              reasonLabel: "Subscribed artifact comment",
              replyCount: 2,
            }),
          ],
        })}
      />
    );

    const fill = (color: Parameters<typeof tagChipClassName>[0]) =>
      tagChipClassName(color)
        .split(" ")
        .filter((token) => token !== "border-current");
    for (const [label, color] of [
      ["Mention", "cyan"],
      ["Review request", "red"],
    ] as const) {
      const tag = screen.getByText(label);
      for (const token of fill(color)) {
        expect(tag.className).toContain(token);
      }
      expect(tag.className).toContain("border-transparent");
      expect(tag.className).not.toContain("border-current");
    }
    const replies = screen.getAllByText("2 replies")[0].className;
    expect(screen.getByText("Thread reply").className).toBe(replies);
    expect(screen.getByText("Subscribed artifact comment").className).toBe(
      screen.getByText("Thread reply").className
    );
  });

  it("puts the unread dot only on the replies of others after what was read", () => {
    threadHooks.data = {
      id: "t1",
      status: "OPEN",
      permissions: { canResolve: true, canReopen: true },
      comments: [
        {
          id: "c0",
          author: { id: "perrin", name: "Perrin", avatarUrl: null },
          body: "seen",
          mentions: [],
          permissions: { canEdit: false, canDelete: false },
          createdAt: "2026-11-11T00:00:00.000Z",
        },
        {
          id: "c1",
          author: { id: "viewer", name: "Me", avatarUrl: null },
          body: "mine",
          mentions: [],
          permissions: { canEdit: false, canDelete: false },
          createdAt: "2026-11-11T00:10:00.000Z",
        },
        {
          id: "c2",
          author: { id: "kaito", name: "Kaito", avatarUrl: null },
          body: "new reply",
          mentions: [],
          permissions: { canEdit: false, canDelete: false },
          createdAt: "2026-11-11T00:20:00.000Z",
        },
      ],
    };
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({
              id: "n1",
              threadId: "t1",
              unread: true,
              readThroughAt: "2026-11-11T00:10:00.000Z",
              createdAt: "2026-11-11T00:00:00.000Z",
            }),
          ],
          selectedId: "n1",
          ...expanded(["n1"]),
        })}
      />
    );

    const turns = screen.getAllByRole("listitem");
    expect(turns.map((turn) => turn.textContent?.includes("Unread"))).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("keeps the snippet while the thread has not loaded", () => {
    threadHooks.data = null;
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", threadId: "t1", snippet: "the latest words" }),
          ],
          selectedId: "n1",
          ...expanded(["n1"]),
        })}
      />
    );

    expect(screen.getByText("the latest words")).toBeTruthy();
  });

  it("keeps every expanded row open and leaves the others collapsed", () => {
    loadThread(["thread body"]);
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", artifactId: "a1", threadId: "t1", snippet: "one" }),
            row({ id: "n2", artifactId: "a2", threadId: "t2", snippet: "two" }),
            row({
              id: "n3",
              artifactId: "a3",
              threadId: "t3",
              snippet: "three",
            }),
          ],
          selectedId: "n2",
          ...expanded(["n1", "n2"]),
        })}
      />
    );

    expect(screen.getAllByText("thread body")).toHaveLength(2);
    expect(screen.getByText("three")).toBeTruthy();
  });

  it("closes an expanded row when its header is pressed, without selecting it", async () => {
    loadThread(["thread body"]);
    const onSelect = vi.fn();
    const onCollapseRow = vi.fn();
    render(
      <InboxListPane
        {...paneProps({
          rows: [row({ id: "n1", threadId: "t1" })],
          onSelect,
          onCollapseRow,
          ...expanded(["n1"]),
        })}
      />
    );

    await userEvent.click(screen.getByTestId("inbox-row-collapse"));

    expect(onCollapseRow).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("leaves an expanded row open when its comments are pressed", async () => {
    loadThread(["thread body"]);
    const onCollapseRow = vi.fn();
    render(
      <InboxListPane
        {...paneProps({
          rows: [row({ id: "n1", threadId: "t1" })],
          onCollapseRow,
          ...expanded(["n1"]),
        })}
      />
    );

    await userEvent.click(screen.getByText("thread body"));

    expect(onCollapseRow).not.toHaveBeenCalled();
  });
});

describe("InboxListPane resolved row", () => {
  it("collapses a resolved thread to one muted line with the Resolved tag", () => {
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", threadResolved: true, replyCount: 3 }),
            row({ id: "n2" }),
          ],
        })}
      />
    );
    const [resolved, waiting] = screen.getAllByRole("article");

    expect(resolved.getAttribute("data-resolved")).toBe("true");
    expect(
      within(resolved).getByText(INBOX_COPY.actions.resolvedTag)
    ).toBeTruthy();
    expect(within(resolved).queryByText("hello")).toBeNull();
    expect(
      within(resolved).queryByText(`3 ${INBOX_COPY.replies.other}`)
    ).toBeNull();
    expect(within(resolved).queryByText(MENTIONED_NAME)).toBeNull();

    expect(waiting.getAttribute("data-resolved")).toBe("false");
    expect(
      within(waiting).queryByText(INBOX_COPY.actions.resolvedTag)
    ).toBeNull();
    expect(within(waiting).getByText("hello")).toBeTruthy();
    expect(
      within(waiting).getByText(`2 ${INBOX_COPY.replies.other}`)
    ).toBeTruthy();
  });

  it("draws no unread weight or dot on a resolved row that is still unread", () => {
    render(
      <InboxListPane
        {...paneProps({
          rows: [
            row({ id: "n1", threadResolved: true, unread: true }),
            row({ id: "n2", unread: true }),
          ],
        })}
      />
    );
    const [resolved, waiting] = screen.getAllByRole("article");

    expect(resolved.getAttribute("data-unread")).toBe("true");
    expect(resolved.className).toContain("bg-surface-1");
    expect(within(resolved).queryByText("Unread")).toBeNull();
    expect(waiting.className).not.toContain("bg-surface-1");
    expect(within(waiting).getByText("Unread")).toBeTruthy();
  });

  it("opens a resolved row when pressed, as any other row", async () => {
    const props = paneProps({
      rows: [row({ id: "n1", threadResolved: true })],
    });
    render(<InboxListPane {...props} />);
    await userEvent.click(
      within(screen.getByRole("article")).getByText(
        INBOX_COPY.actions.resolvedTag
      )
    );
    expect(props.onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "n1" })
    );
  });
});
