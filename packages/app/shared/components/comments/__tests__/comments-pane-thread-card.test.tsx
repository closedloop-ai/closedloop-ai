import { ThreadStatus } from "@repo/api/src/types/comment";
import { CommentAnchorState } from "@repo/api/src/types/comment-anchor";
import { CommentSyncStatus } from "@repo/api/src/types/comment-thread-dto";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_PERMISSIONS,
  desktopSync,
  FULL_CAPABILITIES,
  githubThread,
  makeComment,
  makeThread,
  NO_PERMISSIONS,
} from "../comments-pane.fixtures";
import type {
  CommentsPaneComposerRenderProps,
  CommentsPaneRenderComposer,
} from "../comments-pane-composer";
import type { CommentsPaneCallbacks } from "../comments-pane-contract";
import {
  deleteActionKey,
  editDraftKey,
  NO_ANCHOR_STATE_LABELS,
  reopenActionKey,
  replyDraftKey,
  resolveActionKey,
  retrySyncActionKey,
} from "../comments-pane-model";
import {
  CommentsPaneThreadCard,
  type CommentsPaneThreadCardProps,
} from "../comments-pane-thread-card";

const JUMP_TO_PATTERN = /^Jump to /;

type Overrides = Partial<CommentsPaneThreadCardProps>;

const formatTimestamp = (iso: string) => `at ${iso}`;

function createHarness(overrides: Overrides = {}) {
  const settled: Promise<void>[] = [];
  const composers: CommentsPaneComposerRenderProps[] = [];
  const submit = vi.fn(
    (
      _key: string,
      operation: () => Promise<void> | void,
      _options?: { clearDraft?: boolean }
    ) => {
      settled.push(Promise.resolve(operation()));
    }
  );
  const renderComposer: CommentsPaneRenderComposer = (props) => {
    composers.push(props);
    return (
      <div data-testid={`composer-${props.ariaLabel}`}>
        <span>{`value:${props.value}`}</span>
        <span>{`placeholder:${props.placeholder}`}</span>
        <span>{`submit-label:${props.submitLabel}`}</span>
        <span>{`pending:${props.isPending}`}</span>
        <button
          onClick={() => props.onSubmit({ body: "sent body", mentions: [] })}
          type="button"
        >
          {`go ${props.ariaLabel}`}
        </button>
        <button
          onClick={() =>
            props.onSubmit({
              body: "mentioned",
              mentions: ["user-sam"],
            })
          }
          type="button"
        >
          {`go-mention ${props.ariaLabel}`}
        </button>
        <button onClick={() => props.onCancel?.()} type="button">
          {`cancel ${props.ariaLabel}`}
        </button>
      </div>
    );
  };
  const callbacks: CommentsPaneCallbacks = {
    onDelete: vi.fn(),
    onDraftChange: vi.fn(),
    onEdit: vi.fn(),
    onReopen: vi.fn(),
    onReply: vi.fn(),
    onResolve: vi.fn(),
    onRetrySync: vi.fn(),
    onSelectThread: vi.fn(),
    onRevealAnchor: vi.fn(),
  };
  const props: CommentsPaneThreadCardProps = {
    anchorActive: false,
    anchorStateLabels: NO_ANCHOR_STATE_LABELS,
    callbacks,
    capabilities: FULL_CAPABILITIES,
    drafts: {},
    formatTimestamp,
    isPending: () => false,
    renderComposer,
    revealable: false,
    selected: false,
    submit,
    thread: makeThread({ id: "t1" }),
    ...overrides,
  };
  const view = render(<CommentsPaneThreadCard {...props} />);
  return { callbacks, composers, props, settled, submit, view };
}

async function settle(settled: Promise<void>[]) {
  await act(async () => {
    await Promise.all(settled);
  });
}

function card(container: HTMLElement): HTMLElement {
  const element = container.querySelector("[data-thread-status]");
  if (!(element instanceof HTMLElement)) {
    throw new Error("card not rendered");
  }
  return element;
}

describe("CommentsPaneThreadCard card chrome", () => {
  it("marks an unselected, inactive card as bg-card without aria-current or anchor flags", () => {
    const { view } = createHarness();
    const element = card(view.container);
    expect(element.className).toContain("bg-card");
    expect(element.className).not.toContain("border-primary/50");
    expect(element.hasAttribute("aria-current")).toBe(false);
    expect(element.hasAttribute("data-anchor-active")).toBe(false);
    expect(element.getAttribute("data-thread-status")).toBe(ThreadStatus.Open);
    expect(element.getAttribute("data-anchor-state")).toBe(
      CommentAnchorState.Anchored
    );
    expect(element.hasAttribute("data-sync-state")).toBe(false);
  });

  it("highlights and sets aria-current when selected", () => {
    const { view } = createHarness({ selected: true });
    const element = card(view.container);
    expect(element.getAttribute("aria-current")).toBe("true");
    expect(element.className).toContain("border-primary/50");
    expect(element.className).not.toContain("bg-card");
    expect(element.hasAttribute("data-anchor-active")).toBe(false);
  });

  it("highlights through anchorActive alone and flags data-anchor-active", () => {
    const { view } = createHarness({ anchorActive: true });
    const element = card(view.container);
    expect(element.getAttribute("data-anchor-active")).toBe("true");
    expect(element.className).toContain("border-primary/50");
    expect(element.hasAttribute("aria-current")).toBe(false);
  });

  it("omits anchor-state and carries sync state attributes from the thread", () => {
    const { view } = createHarness({
      thread: makeThread({
        anchorState: null,
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Pending),
      }),
    });
    const element = card(view.container);
    expect(element.hasAttribute("data-anchor-state")).toBe(false);
    expect(element.getAttribute("data-sync-state")).toBe(
      CommentSyncStatus.Pending
    );
  });

  it("is focusable and selectable only when onSelectThread exists", () => {
    const { view } = createHarness({
      callbacks: {
        onDraftChange: vi.fn(),
      },
    });
    const element = card(view.container);
    expect(element.hasAttribute("tabindex")).toBe(false);
    fireEvent.click(element);
    fireEvent.keyDown(element, { key: "Enter" });
    expect(element.getAttribute("data-thread-status")).toBe(ThreadStatus.Open);
  });

  it("selects the thread on click, Enter and Space of the card itself", () => {
    const { callbacks, view } = createHarness();
    const element = card(view.container);
    expect(element.getAttribute("tabindex")).toBe("0");

    fireEvent.click(element);
    fireEvent.keyDown(element, { key: "Enter" });
    fireEvent.keyDown(element, { key: " " });
    expect(callbacks.onSelectThread).toHaveBeenCalledTimes(3);
    expect(callbacks.onSelectThread).toHaveBeenCalledWith("t1");
  });

  it("ignores other keys and keys that bubble from a child", () => {
    const { callbacks, view } = createHarness();
    const element = card(view.container);
    fireEvent.keyDown(element, { key: "a" });
    fireEvent.keyDown(screen.getByText("Body of t1"), { key: "Enter" });
    expect(callbacks.onSelectThread).not.toHaveBeenCalled();
  });

  it("does not select when a click starts inside a data-comment-control", () => {
    const { callbacks } = createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));
    expect(callbacks.onSelectThread).not.toHaveBeenCalled();
  });

  it("selects when the click lands on a non-control child", () => {
    const { callbacks } = createHarness();
    fireEvent.click(screen.getByText("Body of t1"));
    expect(callbacks.onSelectThread).toHaveBeenCalledWith("t1");
  });
});

describe("CommentsPaneThreadCard anchor reveal", () => {
  it("wires the reveal button to onRevealAnchor with the thread when revealable", () => {
    const { callbacks, props } = createHarness({ revealable: true });
    fireEvent.click(screen.getByRole("button", { name: JUMP_TO_PATTERN }));
    expect(callbacks.onRevealAnchor).toHaveBeenCalledWith(props.thread);
  });

  it("offers no reveal button when not revealable", () => {
    createHarness({ revealable: false });
    expect(screen.queryByRole("button", { name: JUMP_TO_PATTERN })).toBeNull();
  });

  it("offers no reveal button when onRevealAnchor is absent", () => {
    createHarness({
      callbacks: { onDraftChange: vi.fn() },
      revealable: true,
    });
    expect(screen.queryByRole("button", { name: JUMP_TO_PATTERN })).toBeNull();
  });
});

describe("CommentsPaneThreadCard root comment", () => {
  it("renders the author, formatted timestamp and body", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({
            author: { avatarUrl: null, id: "u", name: "Jordan Lee" },
            body: "hello there",
            createdAt: "2026-01-02T03:04:05.000Z",
            threadId: "t1",
          }),
        ],
        id: "t1",
      }),
    });
    expect(screen.getByText("Jordan Lee")).toBeTruthy();
    expect(screen.getByText("at 2026-01-02T03:04:05.000Z")).toBeTruthy();
    expect(screen.getByText("hello there")).toBeTruthy();
    expect(screen.queryByText("Resolved")).toBeNull();
  });

  it("falls back to 'Unknown user' for a missing author name and '?' initials", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({
            author: { avatarUrl: null, id: "u", name: null },
            body: "anonymous",
            threadId: "t1",
          }),
        ],
        id: "t1",
      }),
    });
    expect(screen.getByText("Unknown user")).toBeTruthy();
    expect(screen.getByText("?")).toBeTruthy();
  });

  it("drops empty name segments before taking the avatar initial", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({
            author: { avatarUrl: null, id: "u", name: "-zed lovelace" },
            body: "x",
            threadId: "t1",
          }),
        ],
        id: "t1",
      }),
    });
    expect(screen.getByText("Z")).toBeTruthy();
  });

  it("renders nothing for the comment area when the thread has no comments", () => {
    createHarness({ thread: makeThread({ comments: [], id: "t1" }) });
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Reply to comment" })
    ).toBeNull();
  });

  it("uses renderBody output when it returns content, and the raw body when it returns null", () => {
    const renderBody = vi.fn((body: string) =>
      body === "rich" ? <em>rendered rich</em> : null
    );
    createHarness({
      renderBody,
      thread: makeThread({
        comments: [
          makeComment({ body: "rich", threadId: "t1" }),
          makeComment({ body: "plain", threadId: "t1" }),
        ],
        id: "t1",
      }),
    });
    expect(screen.getByText("rendered rich")).toBeTruthy();
    expect(screen.queryByText("rich")).toBeNull();
    expect(screen.getByText("plain")).toBeTruthy();
    expect(renderBody).toHaveBeenCalledWith(
      "plain",
      expect.objectContaining({ body: "plain" })
    );
  });

  it("shows the Resolved chip and the reopen action for a resolved thread", () => {
    const { callbacks, submit } = createHarness({
      thread: makeThread({ id: "t1", status: ThreadStatus.Resolved }),
    });
    expect(screen.getByText("Resolved")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Resolve comment" })
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reopen comment" }));
    expect(submit).toHaveBeenCalledWith(
      reopenActionKey("t1"),
      expect.any(Function),
      { clearDraft: false }
    );
    expect(callbacks.onReopen).toHaveBeenCalledWith("t1");
    expect(callbacks.onResolve).not.toHaveBeenCalled();
  });

  it("offers no reply on a resolved thread", () => {
    createHarness({
      thread: makeThread({ id: "t1", status: ThreadStatus.Resolved }),
    });
    expect(
      screen.queryByRole("button", { name: "Reply to comment" })
    ).toBeNull();
  });

  it("resolves an open thread through submit with the resolve key", () => {
    const { callbacks, submit } = createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Resolve comment" }));
    expect(submit).toHaveBeenCalledWith(
      resolveActionKey("t1"),
      expect.any(Function),
      { clearDraft: false }
    );
    expect(callbacks.onResolve).toHaveBeenCalledWith("t1");
    expect(callbacks.onReopen).not.toHaveBeenCalled();
  });

  it("disables resolve while its action key is pending", () => {
    createHarness({ isPending: (key) => key === resolveActionKey("t1") });
    expect(
      screen
        .getByRole("button", { name: "Resolve comment" })
        .hasAttribute("disabled")
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Delete thread" })
        .hasAttribute("disabled")
    ).toBe(false);
  });

  it("deletes the root comment with its ids and disables while pending", () => {
    const root = makeComment({ body: "root", threadId: "t1" });
    const { callbacks, submit } = createHarness({
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete thread" }));
    expect(submit).toHaveBeenCalledWith(
      deleteActionKey(root.id),
      expect.any(Function),
      { clearDraft: false }
    );
    expect(callbacks.onDelete).toHaveBeenCalledWith({
      commentId: root.id,
      threadId: "t1",
    });
  });

  it("disables delete while the delete key is pending", () => {
    const root = makeComment({ body: "root", threadId: "t1" });
    createHarness({
      isPending: (key) => key === deleteActionKey(root.id),
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    expect(
      screen
        .getByRole("button", { name: "Delete thread" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("hides every action a missing callback or permission removes", () => {
    createHarness({
      callbacks: { onDraftChange: vi.fn() },
    });
    for (const name of [
      "Resolve comment",
      "Reopen comment",
      "Edit comment",
      "Delete thread",
      "Reply to comment",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("hides edit, delete and resolve when permissions are denied", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({
            body: "locked",
            permissions: NO_PERMISSIONS,
            threadId: "t1",
          }),
        ],
        id: "t1",
        permissions: NO_PERMISSIONS,
      }),
    });
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete thread" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Resolve comment" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reply to comment" })
    ).toBeTruthy();
  });
});

describe("CommentsPaneThreadCard GitHub source", () => {
  it("shows the GitHub sync indicator linking to the provider when linkOut is granted", () => {
    createHarness({ thread: githubThread("gh1") });
    const link = screen.getByText("Synced with GitHub").closest("a");
    expect(link?.getAttribute("href")).toBe(
      "https://github.com/closedloop-ai/closedloop-ai/pull/1#discussion_gh1"
    );
  });

  it("renders the indicator without a link when linkOut is not granted", () => {
    createHarness({
      capabilities: { ...FULL_CAPABILITIES, linkOut: false },
      thread: githubThread("gh1"),
    });
    expect(screen.getByText("Synced with GitHub").closest("a")).toBeNull();
  });

  it("shows no GitHub indicator for a native thread", () => {
    createHarness();
    expect(screen.queryByText("Synced with GitHub")).toBeNull();
  });
});

describe("CommentsPaneThreadCard sync state", () => {
  it("shows a Pending status badge for a pending desktop write", () => {
    createHarness({
      thread: makeThread({
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Pending),
      }),
    });
    expect(screen.getByRole("status").textContent).toBe("Pending");
  });

  it("shows nothing for a synced thread", () => {
    createHarness({
      thread: makeThread({
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Synced),
      }),
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells the author 'Sync failed' and retries through submit with the thread id", () => {
    const { callbacks, submit } = createHarness({
      thread: makeThread({
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Failed),
      }),
    });
    expect(screen.getByText("Sync failed")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry syncing trace note" })
    );
    expect(submit).toHaveBeenCalledWith(
      retrySyncActionKey("t1"),
      expect.any(Function),
      { clearDraft: false }
    );
    expect(callbacks.onRetrySync).toHaveBeenCalledWith("t1");
  });

  it("tells a non-author the edit never synced and offers no retry", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({
            body: "theirs",
            permissions: { ...ALL_PERMISSIONS, canEdit: false },
            threadId: "t1",
          }),
        ],
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Abandoned),
      }),
    });
    expect(screen.getByText("Author's edit never synced")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Retry syncing trace note" })
    ).toBeNull();
  });

  it("offers no retry when onRetrySync is absent", () => {
    createHarness({
      callbacks: { onDraftChange: vi.fn() },
      thread: makeThread({
        id: "t1",
        sync: desktopSync(CommentSyncStatus.Failed),
      }),
    });
    expect(screen.getByText("Sync failed")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Retry syncing trace note" })
    ).toBeNull();
  });
});

describe("CommentsPaneThreadCard replies list", () => {
  const replyThread = () =>
    makeThread({
      comments: [
        makeComment({ body: "root body", threadId: "t1" }),
        makeComment({
          author: { avatarUrl: null, id: "u2", name: "Sam Chen" },
          body: "reply body",
          createdAt: "2026-02-02T00:00:00.000Z",
          threadId: "t1",
        }),
      ],
      id: "t1",
    });

  it("renders replies with their author and timestamp", () => {
    createHarness({ thread: replyThread() });
    expect(screen.getByText("reply body")).toBeTruthy();
    expect(screen.getByText("Sam Chen")).toBeTruthy();
    expect(screen.getByText("at 2026-02-02T00:00:00.000Z")).toBeTruthy();
  });

  it("falls back to 'Unknown user' for an unnamed reply author", () => {
    createHarness({
      thread: makeThread({
        comments: [
          makeComment({ body: "root", threadId: "t1" }),
          makeComment({
            author: { avatarUrl: null, id: "u2", name: null },
            body: "reply",
            threadId: "t1",
          }),
        ],
        id: "t1",
      }),
    });
    expect(screen.getByText("Unknown user")).toBeTruthy();
  });

  it("deletes a reply with its own comment id and the reply label", () => {
    const thread = replyThread();
    const { callbacks, submit } = createHarness({ thread });
    const reply = thread.comments[1];
    fireEvent.click(screen.getByRole("button", { name: "Delete reply" }));
    expect(submit).toHaveBeenCalledWith(
      deleteActionKey(reply.id),
      expect.any(Function),
      { clearDraft: false }
    );
    expect(callbacks.onDelete).toHaveBeenCalledWith({
      commentId: reply.id,
      threadId: "t1",
    });
  });

  it("disables reply delete while pending", () => {
    const thread = replyThread();
    createHarness({
      isPending: (key) => key === deleteActionKey(thread.comments[1].id),
      thread,
    });
    expect(
      screen
        .getByRole("button", { name: "Delete reply" })
        .hasAttribute("disabled")
    ).toBe(true);
  });

  it("hides reply edit and delete without permission or callback", () => {
    const thread = replyThread();
    thread.comments[1] = {
      ...thread.comments[1],
      permissions: NO_PERMISSIONS,
    };
    createHarness({ thread });
    expect(screen.queryByRole("button", { name: "Delete reply" })).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "Edit comment" })
    ).toHaveLength(1);
  });

  it("hides reply edit and delete when callbacks are absent", () => {
    createHarness({
      callbacks: { onDraftChange: vi.fn() },
      thread: replyThread(),
    });
    expect(screen.queryByRole("button", { name: "Delete reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull();
  });
});

describe("CommentsPaneThreadCard editing", () => {
  it("starts an edit by seeding a draft with the body and revision", () => {
    const root = makeComment({ body: "orig", revision: 7, threadId: "t1" });
    const { callbacks } = createHarness({
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    expect(callbacks.onDraftChange).toHaveBeenCalledWith(
      editDraftKey(root.id),
      {
        baseRevision: 7,
        body: "orig",
      }
    );
    expect(screen.getByTestId("composer-Edit comment")).toBeTruthy();
    expect(screen.getByText("value:orig")).toBeTruthy();
    expect(screen.getByText("placeholder:Edit comment")).toBeTruthy();
    expect(screen.getByText("submit-label:Save")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit comment" })).toBeNull();
  });

  it("opens the editor from a kept edit draft and shows its text", () => {
    const root = makeComment({ body: "orig", threadId: "t1" });
    createHarness({
      drafts: { [editDraftKey(root.id)]: { baseRevision: 3, body: "typed" } },
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    expect(screen.getByText("value:typed")).toBeTruthy();
  });

  it("saves with the draft's base revision and closes the editor", async () => {
    const root = makeComment({ body: "orig", revision: 9, threadId: "t1" });
    const { callbacks, settled, submit } = createHarness({
      drafts: { [editDraftKey(root.id)]: { baseRevision: 4, body: "typed" } },
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByText("go Edit comment"));
    expect(submit).toHaveBeenCalledWith(
      editDraftKey(root.id),
      expect.any(Function)
    );
    await settle(settled);
    expect(callbacks.onEdit).toHaveBeenCalledWith(root.id, {
      body: "sent body",
      expectedRevision: 4,
      mentions: [],
    });
  });

  it("falls back to the comment revision when the draft has no base revision", async () => {
    const root = makeComment({ body: "orig", revision: 9, threadId: "t1" });
    const { callbacks, settled } = createHarness({
      drafts: { [editDraftKey(root.id)]: { body: "typed" } },
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByText("go-mention Edit comment"));
    await settle(settled);
    expect(callbacks.onEdit).toHaveBeenCalledWith(root.id, {
      body: "mentioned",
      expectedRevision: 9,
      mentions: ["user-sam"],
    });
  });

  it("closes a locally opened editor after a successful save", async () => {
    const root = makeComment({ body: "orig", threadId: "t1" });
    const { settled } = createHarness({
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.click(screen.getByText("go Edit comment"));
    await settle(settled);
    await waitFor(() =>
      expect(screen.queryByTestId("composer-Edit comment")).toBeNull()
    );
    expect(screen.getByText("orig")).toBeTruthy();
  });

  it("cancel drops the edit draft and closes the editor", async () => {
    const root = makeComment({ body: "orig", threadId: "t1" });
    const { callbacks } = createHarness({
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    fireEvent.click(screen.getByText("cancel Edit comment"));
    expect(callbacks.onDraftChange).toHaveBeenLastCalledWith(
      editDraftKey(root.id),
      null
    );
    await waitFor(() =>
      expect(screen.queryByTestId("composer-Edit comment")).toBeNull()
    );
  });

  it("marks the editor pending from isPending on the edit key", () => {
    const root = makeComment({ body: "orig", threadId: "t1" });
    createHarness({
      drafts: { [editDraftKey(root.id)]: { body: "typed" } },
      isPending: (key) => key === editDraftKey(root.id),
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    expect(screen.getByText("pending:true")).toBeTruthy();
  });

  it("edits a reply with the reply's own draft key", () => {
    const root = makeComment({ body: "root", threadId: "t1" });
    const reply = makeComment({
      body: "reply",
      permissions: ALL_PERMISSIONS,
      revision: 2,
      threadId: "t1",
    });
    const { callbacks } = createHarness({
      thread: makeThread({ comments: [root, reply], id: "t1" }),
    });
    const edits = screen.getAllByRole("button", { name: "Edit comment" });
    fireEvent.click(edits[1]);
    expect(callbacks.onDraftChange).toHaveBeenCalledWith(
      editDraftKey(reply.id),
      { baseRevision: 2, body: "reply" }
    );
  });

  it("keeps the plain body when canEdit is false even with an edit draft", () => {
    const root = makeComment({
      body: "orig",
      permissions: NO_PERMISSIONS,
      threadId: "t1",
    });
    createHarness({
      drafts: { [editDraftKey(root.id)]: { body: "typed" } },
      thread: makeThread({ comments: [root], id: "t1" }),
    });
    expect(screen.queryByTestId("composer-Edit comment")).toBeNull();
    expect(screen.getByText("orig")).toBeTruthy();
  });
});

describe("CommentsPaneThreadCard replying", () => {
  it("opens the reply composer from the reply action and hides the action", () => {
    createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));
    expect(screen.getByTestId("composer-Reply to comment")).toBeTruthy();
    expect(screen.getByText("placeholder:Reply...")).toBeTruthy();
    expect(screen.getByText("submit-label:Reply")).toBeTruthy();
    expect(screen.getByText("value:")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Reply to comment" })
    ).toBeNull();
  });

  it("reopens the composer from a kept draft with its text", () => {
    createHarness({
      drafts: { [replyDraftKey("t1")]: { body: "half" } },
    });
    expect(screen.getByText("value:half")).toBeTruthy();
  });

  it("does not show the composer for an empty kept draft", () => {
    createHarness({ drafts: { [replyDraftKey("t1")]: { body: "" } } });
    expect(screen.queryByTestId("composer-Reply to comment")).toBeNull();
  });

  it("does not show the composer without an onReply callback even with a draft", () => {
    createHarness({
      callbacks: { onDraftChange: vi.fn() },
      drafts: { [replyDraftKey("t1")]: { body: "half" } },
    });
    expect(screen.queryByTestId("composer-Reply to comment")).toBeNull();
  });

  it("submits the reply through the reply key", async () => {
    const { callbacks, settled, submit } = createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));
    fireEvent.click(screen.getByText("go Reply to comment"));
    expect(submit).toHaveBeenCalledWith(
      replyDraftKey("t1"),
      expect.any(Function)
    );
    await settle(settled);
    expect(callbacks.onReply).toHaveBeenCalledWith("t1", {
      body: "sent body",
      mentions: [],
    });
    await waitFor(() =>
      expect(screen.queryByTestId("composer-Reply to comment")).toBeNull()
    );
  });

  it("omits mentions entirely when the plain composer collects none", async () => {
    const { callbacks, settled } = createHarness({
      drafts: { [replyDraftKey("t1")]: { body: "plain words" } },
      renderComposer: undefined,
    });
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    await settle(settled);
    expect(callbacks.onReply).toHaveBeenCalledWith("t1", {
      body: "plain words",
    });
  });

  it("forwards mentions when the composer collected them", async () => {
    const { callbacks, settled } = createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));
    fireEvent.click(screen.getByText("go-mention Reply to comment"));
    await settle(settled);
    expect(callbacks.onReply).toHaveBeenCalledWith("t1", {
      body: "mentioned",
      mentions: ["user-sam"],
    });
  });

  it("cancel discards the draft and closes the composer", async () => {
    const { callbacks } = createHarness();
    fireEvent.click(screen.getByRole("button", { name: "Reply to comment" }));
    fireEvent.click(screen.getByText("cancel Reply to comment"));
    expect(callbacks.onDraftChange).toHaveBeenCalledWith(
      replyDraftKey("t1"),
      null
    );
    await waitFor(() =>
      expect(screen.queryByTestId("composer-Reply to comment")).toBeNull()
    );
    expect(
      screen.getByRole("button", { name: "Reply to comment" })
    ).toBeTruthy();
  });

  it("passes the reply pending flag to the composer", () => {
    createHarness({
      drafts: { [replyDraftKey("t1")]: { body: "half" } },
      isPending: (key) => key === replyDraftKey("t1"),
    });
    expect(screen.getByText("pending:true")).toBeTruthy();
  });

  it("offers no reply on a thread whose capabilities deny reply", () => {
    createHarness({
      capabilities: { ...FULL_CAPABILITIES, reply: false },
    });
    expect(
      screen.queryByRole("button", { name: "Reply to comment" })
    ).toBeNull();
  });
});

describe("CommentsPaneThreadCard element ref", () => {
  it("hands the wrapper element to elementRef and tags it with the thread id", () => {
    const elementRef = vi.fn();
    const { view } = createHarness({ elementRef });
    const wrapper = view.container.querySelector('[data-thread-id="t1"]');
    expect(wrapper).toBeTruthy();
    expect(elementRef).toHaveBeenCalledWith(wrapper);
  });
});
