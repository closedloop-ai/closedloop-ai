import { describe, expect, it } from "vitest";
import {
  clampListWidth,
  countArchivedActionable,
  countNeedsAttention,
  DEFAULT_LIST_WIDTH,
  getPrimaryThreadMessage,
  InboxQueryKey,
  readInboxQueryState,
  resolveThreadPreview,
  selectVisibleThreads,
  typeFiltersParam,
  unreadOnlyParam,
  type VisibleThreadsInput,
} from "../inbox-v2-model";
import {
  ArtifactType,
  InboxOrder,
  InboxView,
  Reason,
  type Thread,
  type ThreadMessage,
} from "../inbox-v2-threads";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    previewKey: "key-1",
    artifactId: "A-1",
    artifactTitle: "Title",
    artifactType: ArtifactType.Document,
    anchor: "anchor",
    anchorDetail: "detail",
    author: "Author",
    initials: "AU",
    body: "plain body",
    time: "1 min",
    sort: 1,
    reasons: [],
    unread: false,
    resolved: false,
    href: "/x",
    replies: [],
    ...overrides,
  };
}

function reply(body: string): ThreadMessage {
  return { author: "R", initials: "R", body, time: "now" };
}

function select(overrides: Partial<VisibleThreadsInput>): string[] {
  return selectVisibleThreads({
    archivedIds: [],
    bookmarkedIds: [],
    order: InboxOrder.Newest,
    selectedId: null,
    threads: [],
    typeFilters: [],
    unreadOnly: false,
    view: InboxView.All,
    ...overrides,
  }).map((thread) => thread.id);
}

describe("readInboxQueryState", () => {
  it("returns defaults for empty params", () => {
    expect(readInboxQueryState(new URLSearchParams())).toEqual({
      order: InboxOrder.Newest,
      selectedId: null,
      typeFilters: [],
      unreadOnly: false,
      view: InboxView.Attention,
    });
  });

  it("reads every key", () => {
    const params = new URLSearchParams({
      [InboxQueryKey.Order]: InboxOrder.Oldest,
      [InboxQueryKey.Thread]: "abc",
      [InboxQueryKey.Types]: `${ArtifactType.Issue},${ArtifactType.Session}`,
      [InboxQueryKey.UnreadOnly]: "1",
      [InboxQueryKey.View]: InboxView.Mentions,
    });
    expect(readInboxQueryState(params)).toEqual({
      order: InboxOrder.Oldest,
      selectedId: "abc",
      typeFilters: [ArtifactType.Issue, ArtifactType.Session],
      unreadOnly: true,
      view: InboxView.Mentions,
    });
  });

  it("falls back for unknown view and order, drops unknown types", () => {
    const params = new URLSearchParams({
      [InboxQueryKey.Order]: "sideways",
      [InboxQueryKey.Types]: `bogus,${ArtifactType.Branch},`,
      [InboxQueryKey.UnreadOnly]: "true",
      [InboxQueryKey.View]: "nope",
    });
    expect(readInboxQueryState(params)).toMatchObject({
      order: InboxOrder.Newest,
      typeFilters: [ArtifactType.Branch],
      unreadOnly: false,
      view: InboxView.Attention,
    });
  });

  it("treats an empty view as the default", () => {
    const params = new URLSearchParams({ [InboxQueryKey.View]: "" });
    expect(readInboxQueryState(params).view).toBe(InboxView.Attention);
  });

  it("pins current behavior; looks odd because `in` matches prototype keys", () => {
    const params = new URLSearchParams({ [InboxQueryKey.View]: "constructor" });
    expect(readInboxQueryState(params).view).toBe("constructor");
  });
});

describe("param serializers", () => {
  it("unreadOnlyParam", () => {
    expect(unreadOnlyParam(true)).toBe("1");
    expect(unreadOnlyParam(false)).toBeNull();
  });

  it("typeFiltersParam", () => {
    expect(typeFiltersParam([])).toBeNull();
    expect(typeFiltersParam([ArtifactType.Issue, ArtifactType.Branch])).toBe(
      "issue,branch"
    );
  });
});

describe("selectVisibleThreads", () => {
  const owner = makeThread({ id: "owner", reasons: [Reason.Owner], sort: 1 });
  const mention = makeThread({
    id: "mention",
    reasons: [Reason.Mention],
    sort: 2,
  });
  const resolvedOwner = makeThread({
    id: "resolvedOwner",
    reasons: [Reason.Owner],
    resolved: true,
    sort: 3,
  });
  const update = makeThread({
    id: "update",
    reasons: [Reason.Reply],
    sort: 4,
  });
  const resolvedUpdate = makeThread({
    id: "resolvedUpdate",
    reasons: [Reason.Resolved],
    resolved: true,
    sort: 5,
  });
  const none = makeThread({ id: "none", sort: 6 });
  const threads = [owner, mention, resolvedOwner, update, resolvedUpdate, none];

  it("Attention shows unresolved owner or mention", () => {
    expect(select({ threads, view: InboxView.Attention })).toEqual([
      "mention",
      "owner",
    ]);
  });

  it("Owned excludes resolved and non-owner", () => {
    expect(select({ threads, view: InboxView.Owned })).toEqual(["owner"]);
  });

  it("Mentions excludes resolved and non-mention", () => {
    const resolvedMention = makeThread({
      id: "rm",
      reasons: [Reason.Mention],
      resolved: true,
    });
    expect(
      select({
        threads: [...threads, resolvedMention],
        view: InboxView.Mentions,
      })
    ).toEqual(["mention"]);
  });

  it("Updates matches update reasons even when resolved", () => {
    expect(select({ threads, view: InboxView.Updates })).toEqual([
      "resolvedUpdate",
      "update",
    ]);
  });

  it("Resolved shows only resolved", () => {
    expect(select({ threads, view: InboxView.Resolved })).toEqual([
      "resolvedUpdate",
      "resolvedOwner",
    ]);
  });

  it("All shows every non-archived thread", () => {
    expect(
      select({ threads, view: InboxView.All, archivedIds: ["none"] })
    ).toEqual([
      "resolvedUpdate",
      "update",
      "resolvedOwner",
      "mention",
      "owner",
    ]);
  });

  it("Archive shows only archived, Bookmarks only bookmarked", () => {
    expect(
      select({ threads, view: InboxView.Archive, archivedIds: ["owner"] })
    ).toEqual(["owner"]);
    expect(
      select({ threads, view: InboxView.Bookmarks, bookmarkedIds: ["none"] })
    ).toEqual(["none"]);
  });

  it("Bookmarks view still shows an archived bookmarked thread", () => {
    expect(
      select({
        threads,
        view: InboxView.Bookmarks,
        archivedIds: ["none"],
        bookmarkedIds: ["none"],
      })
    ).toEqual(["none"]);
  });

  it("archived threads are hidden from non-archive views", () => {
    expect(
      select({ threads, view: InboxView.Attention, archivedIds: ["owner"] })
    ).toEqual(["mention"]);
  });

  it("unread only filters, but keeps the selected thread", () => {
    const unread = makeThread({ id: "u", unread: true, sort: 1 });
    const read = makeThread({ id: "r", unread: false, sort: 2 });
    const read2 = makeThread({ id: "r2", unread: false, sort: 3 });
    expect(
      select({ threads: [unread, read, read2], unreadOnly: true })
    ).toEqual(["u"]);
    expect(
      select({
        threads: [unread, read, read2],
        unreadOnly: true,
        selectedId: "r",
      })
    ).toEqual(["r", "u"]);
  });

  it("type filters narrow, but keep the selected thread", () => {
    const issue = makeThread({
      id: "i",
      artifactType: ArtifactType.Issue,
      sort: 1,
    });
    const doc = makeThread({
      id: "d",
      artifactType: ArtifactType.Document,
      sort: 2,
    });
    expect(
      select({ threads: [issue, doc], typeFilters: [ArtifactType.Issue] })
    ).toEqual(["i"]);
    expect(
      select({
        threads: [issue, doc],
        typeFilters: [ArtifactType.Issue],
        selectedId: "d",
      })
    ).toEqual(["d", "i"]);
  });

  it("selected thread is still subject to the view filter", () => {
    expect(
      select({
        threads: [none],
        view: InboxView.Attention,
        selectedId: "none",
      })
    ).toEqual([]);
  });

  it("unread and type filters combine with AND", () => {
    const a = makeThread({
      id: "a",
      unread: true,
      artifactType: ArtifactType.Issue,
    });
    const b = makeThread({
      id: "b",
      unread: false,
      artifactType: ArtifactType.Issue,
    });
    const c = makeThread({
      id: "c",
      unread: true,
      artifactType: ArtifactType.Branch,
    });
    expect(
      select({
        threads: [a, b, c],
        unreadOnly: true,
        typeFilters: [ArtifactType.Issue],
      })
    ).toEqual(["a"]);
  });

  it("orders newest first and oldest first", () => {
    const lo = makeThread({ id: "lo", sort: 1 });
    const hi = makeThread({ id: "hi", sort: 9 });
    expect(select({ threads: [lo, hi], order: InboxOrder.Newest })).toEqual([
      "hi",
      "lo",
    ]);
    expect(select({ threads: [hi, lo], order: InboxOrder.Oldest })).toEqual([
      "lo",
      "hi",
    ]);
  });

  it("does not mutate the input array", () => {
    const input = [
      makeThread({ id: "a", sort: 1 }),
      makeThread({ id: "b", sort: 2 }),
    ];
    select({ threads: input });
    expect(input.map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("counts", () => {
  const actionable = makeThread({ id: "a", reasons: [Reason.Owner] });
  const mention = makeThread({ id: "m", reasons: [Reason.Mention] });
  const resolved = makeThread({
    id: "r",
    reasons: [Reason.Owner],
    resolved: true,
  });
  const other = makeThread({ id: "o", reasons: [Reason.Reply] });
  const threads = [actionable, mention, resolved, other];

  it("countNeedsAttention excludes archived and non-actionable", () => {
    expect(countNeedsAttention(threads, [])).toBe(2);
    expect(countNeedsAttention(threads, ["a"])).toBe(1);
    expect(countNeedsAttention(threads, ["r", "o"])).toBe(2);
  });

  it("countArchivedActionable counts only archived actionable", () => {
    expect(countArchivedActionable(threads, [])).toBe(0);
    expect(countArchivedActionable(threads, ["a", "m", "r", "o"])).toBe(2);
    expect(countArchivedActionable(threads, ["r", "o"])).toBe(0);
  });
});

describe("clampListWidth", () => {
  it("returns the minimum for non-finite input", () => {
    expect(clampListWidth(Number.NaN, 1000)).toBe(320);
    expect(clampListWidth(400, Number.POSITIVE_INFINITY)).toBe(320);
    expect(clampListWidth(Number.POSITIVE_INFINITY, 1000)).toBe(320);
  });

  it("keeps in-range widths", () => {
    expect(clampListWidth(DEFAULT_LIST_WIDTH, 1200)).toBe(DEFAULT_LIST_WIDTH);
  });

  it("floors at the minimum list width", () => {
    expect(clampListWidth(100, 1200)).toBe(320);
  });

  it("caps so the preview keeps its room", () => {
    expect(clampListWidth(900, 1000)).toBe(580);
  });

  it("never drops below the minimum on a narrow workspace", () => {
    expect(clampListWidth(500, 390)).toBe(320);
  });

  it("caps at the workspace width when it is smaller than the room", () => {
    expect(clampListWidth(250, 200)).toBe(320);
  });
});

describe("resolveThreadPreview", () => {
  it("maps each artifact type", () => {
    expect(
      resolveThreadPreview(
        makeThread({ artifactType: ArtifactType.Branch, previewKey: "b1" })
      )
    ).toEqual({ branchId: "b1", kind: "branch" });
    expect(
      resolveThreadPreview(
        makeThread({
          artifactType: ArtifactType.Session,
          previewKey: "s1",
          previewTraceRow: 7,
        })
      )
    ).toEqual({ kind: "session", sessionId: "s1", traceRow: 7 });
    expect(
      resolveThreadPreview(
        makeThread({ artifactType: ArtifactType.Prototype, previewKey: "p1" })
      )
    ).toEqual({
      artifactKind: "prototypes",
      fixtureKey: "p1",
      kind: "specialized",
    });
    expect(
      resolveThreadPreview(
        makeThread({ artifactType: ArtifactType.Issue, previewKey: "i1" })
      )
    ).toEqual({
      artifactKind: "issues-v2",
      fixtureKey: "i1",
      kind: "specialized",
    });
    expect(
      resolveThreadPreview(
        makeThread({ artifactType: ArtifactType.Document, previewKey: "d1" })
      )
    ).toEqual({
      artifactKind: "documents",
      fixtureKey: "d1",
      kind: "specialized",
    });
  });

  it("defaults a session trace row to 0", () => {
    expect(
      resolveThreadPreview(
        makeThread({ artifactType: ArtifactType.Session, previewKey: "s" })
      )
    ).toEqual({ kind: "session", sessionId: "s", traceRow: 0 });
  });

  it("keeps an explicit trace row of 0", () => {
    expect(
      resolveThreadPreview(
        makeThread({
          artifactType: ArtifactType.Session,
          previewKey: "s",
          previewTraceRow: 0,
        })
      )
    ).toMatchObject({ traceRow: 0 });
  });
});

describe("getPrimaryThreadMessage", () => {
  const mentionReply = reply("hey @Ottilie look");

  it("returns the thread's own message when selected", () => {
    const thread = makeThread({ replies: [mentionReply] });
    expect(getPrimaryThreadMessage(thread, true)).toEqual({
      author: thread.author,
      body: thread.body,
      initials: thread.initials,
      time: thread.time,
    });
  });

  it("surfaces a mention reply when the body does not mention the user", () => {
    const thread = makeThread({ replies: [reply("nope"), mentionReply] });
    expect(getPrimaryThreadMessage(thread, false)).toBe(mentionReply);
  });

  it("matches @you case-insensitively", () => {
    const r = reply("ping @YOU please");
    const thread = makeThread({ replies: [r] });
    expect(getPrimaryThreadMessage(thread, false)).toBe(r);
  });

  it("keeps the own message when the body already mentions the user", () => {
    const thread = makeThread({
      body: "@Ottilie hi",
      replies: [mentionReply],
    });
    expect(getPrimaryThreadMessage(thread, false).body).toBe("@Ottilie hi");
  });

  it("keeps the own message when no reply mentions the user", () => {
    const thread = makeThread({ replies: [reply("nothing")] });
    expect(getPrimaryThreadMessage(thread, false).body).toBe("plain body");
  });

  it("requires a word boundary after the handle", () => {
    const thread = makeThread({ replies: [reply("@Andrews hello")] });
    expect(getPrimaryThreadMessage(thread, false).body).toBe("plain body");
  });
});
