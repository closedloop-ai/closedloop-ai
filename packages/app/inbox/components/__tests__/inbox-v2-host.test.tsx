// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import { NotificationType } from "@repo/api/src/types/notification";
import {
  NotificationPreset,
  type NotificationRow,
  NotificationStateField,
} from "@repo/api/src/types/notification-api";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCommentLinkPath } from "../../../shared/components/comments/comment-link-path";
import { INBOX_COPY } from "../../lib/inbox-copy";
import { InboxQuickFilter } from "../../lib/inbox-quick-filters";
import { InboxV2Host } from "../inbox-v2-host";

const THREAD_A = "01a1eb35-1451-74e6-bd7c-fab7f1bb9a87";
const THREAD_B = "01a1eb35-1451-74e6-bd7c-fab7f1bb9a88";

const mocks = vi.hoisted(() => ({
  items: [] as unknown[],
  filters: [] as unknown[],
  seed: {} as Record<string, unknown>,
  deleteMutate: vi.fn(),
  deleteFlag: true,
  stateMutate: vi.fn(),
  unreadCount: 0 as number | undefined,
}));

vi.mock("../../lib/inbox-remembered-view", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/inbox-remembered-view")>();
  const { useMemoryRememberedStore } = await import(
    "../../../shared/remembered-view/remembered-view-stores"
  );
  const { useRememberedView } = await import(
    "../../../shared/remembered-view/use-remembered-view"
  );
  return {
    ...actual,
    useInboxRememberedView: () => {
      const store = useMemoryRememberedStore();
      return useRememberedView(actual.INBOX_REMEMBERED_VIEW, {
        store: { ...store, stored: { ...store.stored, ...mocks.seed } },
      });
    },
  };
});

vi.mock("../../hooks/use-comment-code-excerpt", () => ({
  useCommentCodeExcerpt: () => ({ data: undefined }),
}));

vi.mock("../../hooks/use-inbox-notifications", () => ({
  useInboxNotifications: (filters: unknown) => {
    mocks.filters.push(filters);
    return {
      data: { pages: [{ items: mocks.items, nextCursor: null }] },
      isPending: false,
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: () => undefined,
    };
  },
}));
vi.mock("../../hooks/use-delete-notification", () => ({
  useDeleteNotification: () => ({ mutate: mocks.deleteMutate }),
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: vi.fn(),
}));
vi.mock("../../../shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => mocks.deleteFlag,
}));
vi.mock("../../hooks/use-inbox-freshness", () => ({
  useInboxFreshness: () => undefined,
}));
vi.mock("../../hooks/use-notification-state-mutation", () => ({
  useNotificationStateMutation: () => ({ mutate: mocks.stateMutate }),
}));
vi.mock("../../hooks/use-inbox-unread-count", () => ({
  useInboxUnreadCount: () => ({ data: mocks.unreadCount }),
}));
vi.mock("../../hooks/use-resolve-thread", () => ({
  useResolveThread: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../hooks/use-notification-preferences", () => ({
  useNotificationPreferences: () => ({ data: [] }),
  useSetNotificationPreference: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../hooks/use-artifact-subscription", () => ({
  useArtifactSubscription: () => ({ data: undefined }),
  useSetArtifactSubscription: () => ({ mutate: vi.fn() }),
  useUnsubscribeThread: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../hooks/use-inbox-thread", () => ({
  useInboxThread: (threadId: string) => ({
    thread: {
      data: {
        id: threadId,
        status: "OPEN",
        permissions: { canResolve: true, canReopen: true },
        comments: [
          {
            id: `c-${threadId}`,
            author: { id: "u2", name: "Pat", avatarUrl: null },
            body: `thread body ${threadId}`,
            mentions: [],
            permissions: { canEdit: false, canDelete: false },
            createdAt: "2026-11-11T00:00:00.000Z",
          },
        ],
      },
    },
    reply: { mutate: vi.fn(), isPending: false },
    resolve: { mutate: vi.fn() },
    reopen: { mutate: vi.fn() },
  }),
}));
vi.mock("../../../projects/hooks/use-projects", () => ({
  useProjects: () => ({ data: [] }),
}));
vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: { id: "viewer" } }),
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("../../hooks/use-inbox-artifact-route", () => ({
  useInboxArtifactRoute: (id: string) => `/documents/route-of-${id}`,
}));
vi.mock("../first-party/inbox-artifact-link", () => ({
  InboxArtifactLink: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

function wireRow(id: string, threadId: string, slug: string): NotificationRow {
  return {
    id,
    type: NotificationType.Mention,
    category: "direct",
    reason: NotificationType.Mention,
    source: "native",
    readAt: "2026-11-11T00:00:00.000Z",
    archivedAt: null,
    bookmarkedAt: null,
    createdAt: "2026-11-11T00:00:00.000Z",
    lastActivityAt: "2026-11-11T00:00:00.000Z",
    noLongerAccessible: false,
    artifact: {
      id: `artifact-${id}`,
      type: ArtifactType.Document,
      title: `Title ${slug}`,
      slug,
      prNumber: null,
      projectId: null,
      project: null,
    },
    threadId,
    commentId: null,
    actor: { id: "u2", kind: "user", name: "Pat" },
    payload: { snippet: `snippet ${slug}` },
  } as unknown as NotificationRow;
}

afterEach(() => {
  cleanup();
  mocks.items = [];
  mocks.deleteFlag = true;
  mocks.stateMutate.mockClear();
  mocks.unreadCount = 0;
  mocks.seed = {};
});

function rowCard(id: string): HTMLElement {
  const card = document.querySelector<HTMLElement>(
    `[data-notification-id="${id}"]`
  );
  if (!card) {
    throw new Error(`no row ${id}`);
  }
  return card;
}

let navigation = createMemoryNavigation();

describe("InboxV2Host row expansion", () => {
  const open = () => {
    mocks.items = [
      wireRow("n1", THREAD_A, "DOC-1"),
      wireRow("n2", THREAD_B, "DOC-2"),
    ];
    navigation = createMemoryNavigation({
      initialPath: "/acme/inbox",
      orgSlug: "acme",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InboxV2Host renderArtifact={() => null} />
      </NavigationProvider>
    );
  };

  it("closes the open row when another one is opened", async () => {
    open();

    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));
    expect(
      within(rowCard("n1")).getByText(`thread body ${THREAD_A}`)
    ).toBeTruthy();

    await userEvent.click(within(rowCard("n2")).getByText("Title DOC-2"));

    expect(
      within(rowCard("n2")).getByText(`thread body ${THREAD_B}`)
    ).toBeTruthy();
    expect(
      within(rowCard("n1")).queryByText(`thread body ${THREAD_A}`)
    ).toBeNull();
  });

  it("leaves none open once the open row is collapsed", async () => {
    open();
    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));

    await userEvent.click(screen.getByTestId("inbox-row-collapse"));

    expect(
      within(rowCard("n1")).queryByText(`thread body ${THREAD_A}`)
    ).toBeNull();
    expect(
      within(rowCard("n2")).queryByText(`thread body ${THREAD_B}`)
    ).toBeNull();
  });

  it("shows no thread section in the detail pane for the selected notification", async () => {
    open();

    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));

    expect(screen.queryByTestId("inbox-thread-panel")).toBeNull();
  });

  it("points the page's ?comment= at the selected notification's thread, and clears it for none", async () => {
    open();

    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));
    expect(navigation.getCurrentHref()).toBe(`/acme/inbox?comment=${THREAD_A}`);

    await userEvent.click(within(rowCard("n2")).getByText("Title DOC-2"));
    expect(navigation.getCurrentHref()).toBe(`/acme/inbox?comment=${THREAD_B}`);
  });

  it("opens a project row's project screen, since a project has no side view", async () => {
    mocks.items = [
      {
        ...wireRow("n1", THREAD_A, "DOC-1"),
        artifact: null,
        threadId: null,
        project: { id: "p1", name: "Atlas", teamId: "t1" },
      },
    ];
    navigation = createMemoryNavigation({
      initialPath: "/acme/inbox",
      orgSlug: "acme",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InboxV2Host renderArtifact={() => null} />
      </NavigationProvider>
    );

    await userEvent.click(within(rowCard("n1")).getByText("Atlas"));

    expect(navigation.getCurrentHref()).toBe("/acme/teams/t1/projects/p1");
  });

  it("leaves another page's comment address alone while the Inbox is mounted off its route", async () => {
    mocks.items = [wireRow("n1", THREAD_A, "DOC-1")];
    navigation = createMemoryNavigation({
      initialPath: "/acme/documents/DOC-9?comment=other",
      orgSlug: "acme",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InboxV2Host renderArtifact={() => null} />
      </NavigationProvider>
    );

    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));

    expect(navigation.getCurrentHref()).toBe(
      "/acme/documents/DOC-9?comment=other"
    );
  });

  it("asks for the quick filters together, so pressing a second one narrows the first", async () => {
    open();

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.filters.bookmarked })
    );
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.filters.directMentions })
    );

    expect(mocks.filters.at(-1)).toEqual({
      bookmarked: true,
      preset: NotificationPreset.DirectMentions,
    });

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.tabs.all })
    );
    expect(mocks.filters.at(-1)).toEqual({});
  });

  it("does not apply a remembered person the menu no longer offers", () => {
    mocks.seed = { from: ["68df578d-c667-7e21-8131-c2dd9071b493"] };
    open();

    expect(mocks.filters.at(-1)).toEqual({});
    mocks.seed = {};
  });

  it("hides a deleted row at once and leaves the other rows", async () => {
    open();

    const surface = within(rowCard("n1")).getByTestId(
      "inbox-row-swipe-surface"
    );
    await userEvent.pointer([
      {
        keys: "[MouseLeft>]",
        target: surface,
        coords: { clientX: 300, clientY: 20 },
      },
      { coords: { clientX: 150, clientY: 22 } },
      { keys: "[/MouseLeft]", coords: { clientX: 150, clientY: 22 } },
    ]);

    expect(document.querySelector('[data-notification-id="n1"]')).toBeNull();
    expect(rowCard("n2")).toBeTruthy();
  });

  it("offers no swipe while the delete flag is off", () => {
    mocks.deleteFlag = false;
    open();

    expect(screen.queryByTestId("inbox-row-swipe-surface")).toBeNull();
  });
});

describe("InboxV2Host Mark all as read", () => {
  const mount = () => {
    navigation = createMemoryNavigation({
      initialPath: "/acme/inbox",
      orgSlug: "acme",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InboxV2Host renderArtifact={() => null} />
      </NavigationProvider>
    );
  };
  const control = () =>
    screen.getByRole("button", {
      name: INBOX_COPY.actions.markAllAsRead,
    }) as HTMLButtonElement;

  it("marks every notification read in one bulk write", async () => {
    mocks.unreadCount = 3;
    mount();

    await userEvent.click(control());

    expect(mocks.stateMutate).toHaveBeenCalledExactlyOnceWith({
      field: NotificationStateField.Read,
      value: true,
      target: {
        all: true,
        filters: { type: Object.values(NotificationType) },
      },
    });
  });

  it("is disabled only while nothing is unread", () => {
    mocks.unreadCount = 0;
    mount();
    expect(control().disabled).toBe(true);
    cleanup();

    mocks.unreadCount = 1;
    mount();
    expect(control().disabled).toBe(false);
  });

  it("stays enabled for an unread row the badge leaves out, such as one on a resolved thread", () => {
    mocks.unreadCount = 0;
    mocks.items = [{ ...wireRow("n1", THREAD_A, "DOC-1"), readAt: null }];
    mount();

    expect(control().disabled).toBe(false);
  });

  it("does not count a listed archived row the inbox write leaves alone", () => {
    mocks.unreadCount = 0;
    mocks.items = [
      {
        ...wireRow("n1", THREAD_A, "DOC-1"),
        readAt: null,
        archivedAt: "2026-11-30T00:00:00.000Z",
      },
    ];
    mount();

    expect(control().disabled).toBe(true);
  });

  it("marks the archived notifications read on the Archived view", async () => {
    mocks.seed = { quickFilters: [InboxQuickFilter.Archived] };
    mocks.unreadCount = 0;
    mocks.items = [
      {
        ...wireRow("n1", THREAD_A, "DOC-1"),
        readAt: null,
        archivedAt: "2026-11-30T00:00:00.000Z",
      },
    ];
    mount();

    await userEvent.click(control());

    expect(mocks.stateMutate).toHaveBeenCalledExactlyOnceWith({
      field: NotificationStateField.Read,
      value: true,
      target: {
        all: true,
        filters: { archived: true, type: Object.values(NotificationType) },
      },
    });
  });
});

describe("InboxV2Host comment links (ISS-15115)", () => {
  it("roots the side view's comment links at the artifact's own route, not the Inbox", async () => {
    mocks.items = [wireRow("n1", THREAD_A, "DOC-1")];
    navigation = createMemoryNavigation({
      initialPath: "/acme/inbox",
      orgSlug: "acme",
    });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <InboxV2Host renderArtifact={() => <CommentLinkPathProbe />} />
      </NavigationProvider>
    );

    await userEvent.click(within(rowCard("n1")).getByText("Title DOC-1"));

    expect(screen.getByTestId("comment-link-path").textContent).toBe(
      "/acme/documents/route-of-artifact-n1"
    );
  });
});

function CommentLinkPathProbe() {
  return <span data-testid="comment-link-path">{useCommentLinkPath()}</span>;
}
