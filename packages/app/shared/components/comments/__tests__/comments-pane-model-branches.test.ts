import { ThreadSource } from "@repo/api/src/types/comment";
import {
  CodeCommentSide,
  type CommentAnchor,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentSyncStatus } from "@repo/api/src/types/comment-thread-dto";
import { describe, expect, it } from "vitest";
import {
  desktopSync,
  FULL_CAPABILITIES,
  githubThread,
  makeThread,
  traceAnchor,
} from "../comments-pane.fixtures";
import {
  anchorPreviewText,
  canCreateThread,
  clampCommentsRailWidth,
  commentsPaneFilterLabel,
  commentsRailWidthBounds,
  commentsScopeAnnouncement,
  deleteActionKey,
  editDraftKey,
  isAnchorRevealable,
  isSameAnchor,
  parsePullRequestKey,
  reopenActionKey,
  replyDraftKey,
  resolveActionKey,
  retrySyncActionKey,
  threadAffordances,
  threadInBranchScope,
} from "../comments-pane-model";

const artifactAnchor: CommentAnchor = { kind: CommentAnchorKind.Artifact };
const textAnchor: CommentAnchor = {
  kind: CommentAnchorKind.Text,
  documentVersion: 2,
  quote: { exact: "exact words", prefix: "pre", suffix: "suf" },
};
const codeAnchor: CommentAnchor = {
  kind: CommentAnchorKind.Code,
  repository: "acme/web",
  commitSha: "a".repeat(40),
  path: "src/a.ts",
  side: CodeCommentSide.Right,
  startLine: 1,
  endLine: 9,
};
const prototypeAnchor: CommentAnchor = {
  kind: CommentAnchorKind.Prototype,
  prototypeVersionId: "pv-1",
  route: "/home",
  anchorId: "anchor-1",
};

describe("comments pane action keys", () => {
  it("namespaces each draft and action key by its id", () => {
    expect([
      replyDraftKey("t1"),
      editDraftKey("c1"),
      deleteActionKey("c1"),
      resolveActionKey("t1"),
      reopenActionKey("t1"),
      retrySyncActionKey("t1"),
    ]).toEqual([
      "reply:t1",
      "edit:c1",
      "delete:c1",
      "resolve:t1",
      "reopen:t1",
      "retry:t1",
    ]);
  });
});

describe("canCreateThread", () => {
  const target = { anchor: traceAnchor("x") };

  it("allows a target whose anchor kind the source accepts", () => {
    expect(canCreateThread(FULL_CAPABILITIES, target)).toBe(true);
  });

  it.each([
    [
      "the capability is off",
      { ...FULL_CAPABILITIES, createThread: false },
      target,
    ],
    ["there is no target", FULL_CAPABILITIES, null],
    ["the target is undefined", FULL_CAPABILITIES, undefined],
    [
      "the anchor kind is not accepted",
      FULL_CAPABILITIES,
      { anchor: textAnchor },
    ],
  ])("refuses when %s", (_name, capabilities, candidate) => {
    expect(canCreateThread(capabilities, candidate)).toBe(false);
  });
});

describe("thread affordances edge cases", () => {
  it("offers no link-out when the provider names none", () => {
    expect(
      threadAffordances(FULL_CAPABILITIES, githubThread("gh", { provider: {} }))
        .linkOut
    ).toBeNull();
  });

  it("offers no retry when a failed-sync thread has no comments", () => {
    const thread = makeThread({
      id: "empty",
      comments: [],
      sync: desktopSync(CommentSyncStatus.Failed),
    });
    expect(threadAffordances(FULL_CAPABILITIES, thread).retrySync).toBe(false);
  });
});

describe("isAnchorRevealable edge cases", () => {
  it("never reveals a thread without an anchor", () => {
    expect(
      isAnchorRevealable(makeThread({ id: "n", anchor: null }), [
        CommentAnchorKind.Trace,
      ])
    ).toBe(false);
  });

  it("never reveals an artifact-wide anchor even when that kind is listed", () => {
    expect(
      isAnchorRevealable(makeThread({ id: "w", anchor: artifactAnchor }), [
        CommentAnchorKind.Artifact,
      ])
    ).toBe(false);
  });

  it("never reveals an orphaned anchor", () => {
    expect(
      isAnchorRevealable(
        makeThread({ id: "o", anchorState: CommentAnchorState.Orphaned }),
        [CommentAnchorKind.Trace]
      )
    ).toBe(false);
  });
});

describe("anchorPreviewText", () => {
  it.each<[string, CommentAnchor | null, string | null]>([
    ["no anchor", null, null],
    ["an artifact anchor", artifactAnchor, null],
    ["a trace anchor", traceAnchor("picked"), "picked"],
    ["a text anchor", textAnchor, "exact words"],
    ["a code anchor with a line", codeAnchor, "src/a.ts:9"],
    [
      "a code anchor without a line",
      { ...codeAnchor, endLine: null } as CommentAnchor,
      "src/a.ts",
    ],
    ["a prototype anchor without context", prototypeAnchor, null],
    [
      "a prototype anchor with context",
      { ...prototypeAnchor, textContext: "Buy now" } as CommentAnchor,
      "Buy now",
    ],
  ])("reads %s", (_name, anchor, expected) => {
    expect(anchorPreviewText(anchor)).toBe(expected);
  });
});

describe("isSameAnchor across kinds", () => {
  it("treats two artifact anchors as the same and an artifact vs trace as different", () => {
    expect(
      isSameAnchor(artifactAnchor, { kind: CommentAnchorKind.Artifact })
    ).toBe(true);
    expect(isSameAnchor(artifactAnchor, traceAnchor("x"))).toBe(false);
    expect(isSameAnchor(undefined, artifactAnchor)).toBe(false);
  });

  it("compares text anchors by version and quote parts, ignoring position", () => {
    expect(
      isSameAnchor(textAnchor, {
        ...textAnchor,
        position: { start: 1, end: 2 },
      } as CommentAnchor)
    ).toBe(true);
    expect(
      isSameAnchor(textAnchor, {
        ...textAnchor,
        documentVersion: 3,
      } as CommentAnchor)
    ).toBe(false);
    expect(
      isSameAnchor(textAnchor, {
        ...textAnchor,
        quote: { ...textAnchor.quote, exact: "other" },
      } as CommentAnchor)
    ).toBe(false);
    expect(
      isSameAnchor(textAnchor, {
        ...textAnchor,
        quote: { exact: "exact words", prefix: "x", suffix: "suf" },
      } as CommentAnchor)
    ).toBe(false);
    expect(
      isSameAnchor(textAnchor, {
        ...textAnchor,
        quote: { exact: "exact words", prefix: "pre", suffix: "x" },
      } as CommentAnchor)
    ).toBe(false);
    expect(isSameAnchor(textAnchor, codeAnchor)).toBe(false);
  });

  it("compares code anchors by every identity field", () => {
    expect(isSameAnchor(codeAnchor, { ...codeAnchor })).toBe(true);
    for (const change of [
      { repository: "acme/api" },
      { commitSha: "b".repeat(40) },
      { path: "src/b.ts" },
      { side: CodeCommentSide.Left },
      { startLine: 2 },
      { endLine: 10 },
    ]) {
      expect(
        isSameAnchor(codeAnchor, { ...codeAnchor, ...change } as CommentAnchor)
      ).toBe(false);
    }
    expect(isSameAnchor(codeAnchor, prototypeAnchor)).toBe(false);
  });

  it("compares prototype anchors by version, route and anchor id", () => {
    expect(
      isSameAnchor(prototypeAnchor, {
        ...prototypeAnchor,
        textContext: "x",
      } as CommentAnchor)
    ).toBe(true);
    for (const change of [
      { prototypeVersionId: "pv-2" },
      { route: "/other" },
      { anchorId: "anchor-2" },
    ]) {
      expect(
        isSameAnchor(prototypeAnchor, {
          ...prototypeAnchor,
          ...change,
        } as CommentAnchor)
      ).toBe(false);
    }
    expect(isSameAnchor(prototypeAnchor, textAnchor)).toBe(false);
  });

  it("compares trace anchors by each offset and turn", () => {
    const base = traceAnchor("abc");
    expect(isSameAnchor(base, { ...base, traceId: "t2" })).toBe(false);
    expect(isSameAnchor(base, { ...base, turnId: "t2" })).toBe(false);
    expect(isSameAnchor(base, { ...base, startOffset: 1 })).toBe(false);
    expect(isSameAnchor(base, { ...base, endOffset: 1 })).toBe(false);
    expect(isSameAnchor(base, textAnchor)).toBe(false);
  });
});

describe("commentsPaneFilterLabel", () => {
  it.each([
    ["all", false, "All comments"],
    ["all", true, "All"],
    ["open", false, "Open comments"],
    ["open", true, "Open"],
    [CommentAnchorKind.Text, false, "Content comments"],
    [CommentAnchorKind.Text, true, "Content"],
    [CommentAnchorKind.Trace, false, "Trace comments"],
    [CommentAnchorKind.Code, true, "Code"],
  ] as const)("labels %s (compact %s) as %s", (filter, compact, expected) => {
    expect(commentsPaneFilterLabel(filter, compact)).toBe(expected);
  });
});

describe("threadInBranchScope without a scope", () => {
  it("keeps every thread when no scope is given", () => {
    expect(threadInBranchScope(githubThread("gh"), undefined)).toBe(true);
  });

  it("keeps a native thread on the Details tab and one without a session anchor on Sessions", () => {
    const scope = {
      renderedSessionIds: ["session-a"],
      selectedPullRequestKey: null,
    };
    expect(
      threadInBranchScope(makeThread({ id: "d" }), { ...scope, tab: "details" })
    ).toBe(true);
    expect(
      threadInBranchScope(makeThread({ id: "p", anchor: prototypeAnchor }), {
        ...scope,
        tab: "sessions",
      })
    ).toBe(true);
  });

  it("drops a provider thread whose name a malformed selected key cannot match", () => {
    const thread = githubThread("gh", { provider: { pullRequestNumber: 1 } });
    expect(thread.source).toBe(ThreadSource.Github);
    expect(
      threadInBranchScope(thread, {
        renderedSessionIds: [],
        selectedPullRequestKey: "no-number",
        tab: "details",
      })
    ).toBe(false);
  });

  it("keeps a provider thread naming only a repository by that repository", () => {
    const scope = {
      renderedSessionIds: [],
      selectedPullRequestKey: "acme/web#4",
      tab: "details" as const,
    };
    expect(
      threadInBranchScope(
        githubThread("a", { provider: { repositoryFullName: "acme/web" } }),
        scope
      )
    ).toBe(true);
    expect(
      threadInBranchScope(
        githubThread("b", { provider: { repositoryFullName: "acme/api" } }),
        scope
      )
    ).toBe(false);
  });
});

describe("commentsScopeAnnouncement", () => {
  it("names the selected pull request on Details", () => {
    expect(
      commentsScopeAnnouncement({
        renderedSessionIds: [],
        selectedPullRequestKey: "acme/web#4",
        tab: "details",
      })
    ).toBe("Comments updated for Branch details and pull request acme/web#4.");
  });

  it("says no pull request is selected on Details", () => {
    expect(
      commentsScopeAnnouncement({
        renderedSessionIds: [],
        selectedPullRequestKey: null,
        tab: "details",
      })
    ).toBe("Comments updated for Branch details. No pull request is selected.");
  });

  it("counts rendered Sessions on the Sessions tab", () => {
    expect(
      commentsScopeAnnouncement({
        renderedSessionIds: ["a", "b"],
        selectedPullRequestKey: null,
        tab: "sessions",
      })
    ).toBe(
      "Comments updated for Sessions and timeline. 2 rendered Sessions included."
    );
  });
});

describe("parsePullRequestKey", () => {
  it.each([
    [null, null],
    [undefined, null],
    ["", null],
    ["#5", null],
    ["acme/web", null],
    ["acme/web#0", null],
    ["acme/web#-2", null],
    ["acme/web#1.5", null],
    ["acme/web#abc", null],
    ["acme/web#12", { repository: "acme/web", number: 12 }],
    ["a#b/c#3", { repository: "a#b/c", number: 3 }],
  ])("parses %s", (key, expected) => {
    expect(parsePullRequestKey(key)).toEqual(expected);
  });
});

describe("rail width bounds", () => {
  it("uses the fixed bounds when no container width is known", () => {
    expect(commentsRailWidthBounds()).toEqual({ min: 280, max: 560 });
  });

  it("caps both bounds at a container narrower than the minimum", () => {
    expect(commentsRailWidthBounds(100)).toEqual({ min: 100, max: 100 });
    expect(clampCommentsRailWidth(400, 100)).toBe(100);
  });
});
