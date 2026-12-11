// @vitest-environment jsdom
import { ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INBOX_COPY } from "../../../lib/inbox-copy";
import {
  InboxThreadComments,
  InboxThreadComposer,
} from "../inbox-thread-expansion";

const picked: {
  mentions: string[];
  mentionRanges: { userId: string; start: number; end: number }[];
} = { mentions: [], mentionRanges: [] };

vi.mock("../../../../users/components/org-mention-composer", () => ({
  OrgMentionComposer: (props: {
    ariaLabel?: string;
    defaultValue?: string;
    isPending?: boolean;
    leadingActions?: React.ReactNode;
    submitLabel?: string;
    cancelLabel?: string;
    onCancel?: () => void;
    onSubmit: (payload: {
      body: string;
      mentions: string[];
      mentionRanges: { userId: string; start: number; end: number }[];
    }) => unknown;
  }) => (
    <div>
      <textarea
        aria-label={props.ariaLabel ?? "edit box"}
        defaultValue={props.defaultValue}
      />
      {props.leadingActions}
      <button
        disabled={props.isPending}
        onClick={() => {
          const box = document.querySelector<HTMLTextAreaElement>(
            `textarea[aria-label="${props.ariaLabel ?? "edit box"}"]`
          );
          Promise.resolve(
            props.onSubmit({
              body: box?.value ?? "",
              mentions: picked.mentions,
              mentionRanges: picked.mentionRanges,
            })
          ).catch(() => undefined);
        }}
        type="button"
      >
        {props.submitLabel}
      </button>
      <button onClick={props.onCancel} type="button">
        {props.cancelLabel}
      </button>
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  picked.mentions = [];
  picked.mentionRanges = [];
});

const NO_USERS = new Map();
const NO_NEW: ReadonlySet<string> = new Set();

function thread(over: Partial<CommentThreadDto> = {}): CommentThreadDto {
  return {
    id: "t1",
    status: ThreadStatus.Open,
    permissions: { canResolve: true, canReopen: true },
    comments: [
      {
        id: "c1",
        author: { id: "u1", name: "Ada", avatarUrl: null },
        body: "first turn",
        mentions: [],
        permissions: { canEdit: false, canDelete: false },
        createdAt: "2026-11-11T00:00:00.000Z",
      },
      {
        id: "c2",
        author: { id: "u2", name: "Grace", avatarUrl: null },
        body: "hello @Sam there",
        mentions: ["u3"],
        permissions: { canEdit: false, canDelete: false },
        mentionRanges: [{ userId: "u3", start: 6, end: 10 }],
        createdAt: "2026-11-11T01:00:00.000Z",
      },
    ],
    ...over,
  } as unknown as CommentThreadDto;
}

function handlers() {
  return {
    onReply: vi.fn(() => Promise.resolve()),
    replying: false,
    onResolve: vi.fn(),
    onReopen: vi.fn(),
    onUnsubscribe: vi.fn(),
  };
}

describe("InboxThreadComments", () => {
  it("shows every turn once, oldest first", () => {
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={thread()}
        usersById={NO_USERS}
      />
    );

    const turns = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toContain("first turn");
    expect(turns[1]).toContain("there");
  });

  it("names a comment's author when their avatar is hovered", () => {
    vi.useFakeTimers();
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={thread()}
        usersById={NO_USERS}
      />
    );
    const [firstTurn] = screen.getAllByRole("listitem");
    const avatar = firstTurn?.querySelector('[data-slot="avatar"]');
    if (!avatar) {
      throw new Error("no author avatar rendered");
    }

    hoverAvatar(avatar);

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Ada");
  });

  it("marks an @mention at its returned position", () => {
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={thread()}
        usersById={NO_USERS}
      />
    );

    expect(screen.getByText("@Sam")).toBeTruthy();
  });

  it("puts the unread dot on each new reply, and only on those", () => {
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={new Set(["c2"])}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={thread()}
        usersById={NO_USERS}
      />
    );

    const turns = screen.getAllByRole("listitem");
    expect(turns[0].textContent).not.toContain("Unread");
    expect(turns[1].textContent).toContain("Unread");
  });
});

describe("InboxThreadComments edit and delete", () => {
  const ownable = () => {
    const base = thread();
    return {
      ...base,
      comments: [
        {
          ...base.comments[0],
          revision: 3,
          permissions: { canEdit: true, canDelete: true },
        },
        {
          ...base.comments[1],
          revision: 1,
          permissions: { canEdit: false, canDelete: false },
        },
      ],
    } as unknown as CommentThreadDto;
  };
  const mount = () => {
    const onEdit = vi.fn().mockResolvedValue(undefined);
    const onDelete = vi.fn();
    const ui = (thread: CommentThreadDto) => (
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={onDelete}
        onEditComment={onEdit}
        thread={thread}
        usersById={NO_USERS}
      />
    );
    const view = render(ui(ownable()));
    return {
      onEdit,
      onDelete,
      rerenderWith: (t: CommentThreadDto) => view.rerender(ui(t)),
    };
  };

  it("offers Edit and Delete only on a comment the server lets the viewer change", () => {
    mount();

    expect(
      screen.getAllByRole("button", { name: "Edit comment" })
    ).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: INBOX_COPY.actions.delete })
    ).toHaveLength(1);
  });

  it("deletes the comment it was pressed on", async () => {
    const { onDelete } = mount();

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.delete })
    );

    expect(onDelete).toHaveBeenCalledWith("c1");
  });

  it("saves an edit against the revision the comment was read at", async () => {
    const { onEdit } = mount();

    await userEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const box = screen.getByLabelText("edit box");
    await userEvent.clear(box);
    await userEvent.type(box, "changed");
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.saveEdit })
    );

    expect(onEdit).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ body: "changed", expectedRevision: 3 })
    );
    expect(screen.queryByLabelText("edit box")).toBeNull();
  });

  it("keeps the editor and its draft open when the save fails", async () => {
    const { onEdit } = mount();
    onEdit.mockRejectedValue(new Error("conflict"));

    await userEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    await userEvent.type(screen.getByLabelText("edit box"), " more");
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.saveEdit })
    );

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByLabelText("edit box") as HTMLTextAreaElement).value
    ).toContain("more");
  });

  it("saves against the revision the editor opened on, not one a refetch moved to", async () => {
    const { onEdit, rerenderWith } = mount();

    await userEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    const moved = ownable();
    moved.comments[0] = { ...moved.comments[0], revision: 9 } as never;
    rerenderWith(moved);
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.saveEdit })
    );

    expect(onEdit).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ expectedRevision: 3 })
    );
  });

  it("leaves the comment untouched when the edit is cancelled", async () => {
    const { onEdit } = mount();

    await userEvent.click(screen.getByRole("button", { name: "Edit comment" }));
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.cancelEdit })
    );

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByText("first turn")).toBeTruthy();
  });
});

describe("InboxThreadComments scrolling", () => {
  const longThread = (count: number) => ({
    ...thread(),
    comments: Array.from({ length: count }, (_, index) => ({
      ...thread().comments[0],
      id: `c${index}`,
    })),
  });

  it("scrolls once the thread has more than four comments", () => {
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={longThread(5)}
        usersById={NO_USERS}
      />
    );

    expect(screen.getByTestId("inbox-thread").className).toContain(
      "overflow-y-auto"
    );
  });

  it("grows to fit a thread of four comments or fewer", () => {
    render(
      <InboxThreadComments
        copy={INBOX_COPY}
        newCommentIds={NO_NEW}
        onDeleteComment={vi.fn()}
        onEditComment={vi.fn()}
        thread={longThread(4)}
        usersById={NO_USERS}
      />
    );

    expect(screen.getByTestId("inbox-thread").className).not.toContain(
      "overflow-y-auto"
    );
  });
});

describe("InboxThreadComposer", () => {
  it("sends the reply with the members it mentions and where, through the mention composer", async () => {
    const h = handlers();
    picked.mentions = ["u3"];
    picked.mentionRanges = [{ userId: "u3", start: 6, end: 10 }];
    render(
      <InboxThreadComposer copy={INBOX_COPY} expansion={h} thread={thread()} />
    );

    await userEvent.type(
      screen.getByLabelText(INBOX_COPY.actions.reply),
      "hello @Sam"
    );
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.reply })
    );

    expect(h.onReply).toHaveBeenCalledWith({
      body: "hello @Sam",
      mentions: ["u3"],
      mentionRanges: [{ userId: "u3", start: 6, end: 10 }],
    });
  });

  it("does not send the same draft again while a reply is in flight", async () => {
    render(
      <InboxThreadComposer
        copy={INBOX_COPY}
        expansion={{ ...handlers(), replying: true }}
        thread={thread()}
      />
    );
    await userEvent.type(screen.getByLabelText(INBOX_COPY.actions.reply), "hi");

    expect(
      (
        screen.getByRole("button", {
          name: INBOX_COPY.actions.reply,
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it("resolves an open thread and reopens a resolved one, and offers no reply once resolved", async () => {
    const h = handlers();
    const { rerender } = render(
      <InboxThreadComposer copy={INBOX_COPY} expansion={h} thread={thread()} />
    );
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.resolve })
    );
    expect(h.onResolve).toHaveBeenCalledTimes(1);

    rerender(
      <InboxThreadComposer
        copy={INBOX_COPY}
        expansion={h}
        thread={thread({ status: ThreadStatus.Resolved })}
      />
    );
    expect(screen.queryByLabelText(INBOX_COPY.actions.reply)).toBeNull();
    expect(screen.getByText(INBOX_COPY.actions.resolvedNote)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.reopen })
    );
    expect(h.onReopen).toHaveBeenCalledTimes(1);
  });

  it("offers Resolve on an open thread even when the server's per-thread permission says no", () => {
    render(
      <InboxThreadComposer
        copy={INBOX_COPY}
        expansion={handlers()}
        thread={thread({
          permissions: { canResolve: false, canReopen: false },
        } as Partial<CommentThreadDto>)}
      />
    );

    expect(
      screen.getByRole("button", { name: INBOX_COPY.actions.resolve })
    ).toBeTruthy();
  });

  it("hides Reopen on a resolved thread when the server's permission says no", () => {
    render(
      <InboxThreadComposer
        copy={INBOX_COPY}
        expansion={handlers()}
        thread={thread({
          status: ThreadStatus.Resolved,
          permissions: { canResolve: false, canReopen: false },
        } as Partial<CommentThreadDto>)}
      />
    );

    expect(
      screen.queryByRole("button", { name: INBOX_COPY.actions.reopen })
    ).toBeNull();
  });

  it("unsubscribes from this one thread", async () => {
    const h = handlers();
    render(
      <InboxThreadComposer copy={INBOX_COPY} expansion={h} thread={thread()} />
    );

    await userEvent.click(
      screen.getByRole("button", {
        name: INBOX_COPY.subscriptions.unsubscribeThread,
      })
    );

    expect(h.onUnsubscribe).toHaveBeenCalledTimes(1);
  });
});
