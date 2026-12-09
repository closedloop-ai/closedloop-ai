import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import {
  CommentSurface,
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import { traceTextAnchorToCommentAnchor } from "@repo/api/src/types/comment-anchor";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  type ArtifactCommentsResponse,
  CommentSyncStatus,
  type CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
  DEFAULT_COMMENTS_WIDTH,
  showCommentsPaneTransiently,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fakeCommentsSource,
  ORG_ID,
} from "../../../../shared/comments/__tests__/comments-test-source";
import type { CommentsDataSource } from "../../../../shared/comments/comments-data-source";
import { COPY_COMMENT_LINK_LABEL } from "../../../../shared/components/comments/comment-control-labels";
import {
  capabilitiesFor,
  desktopSync,
  FULL_CAPABILITIES,
  githubThread,
  makeComment,
  makeThread,
  NO_PERMISSIONS,
  traceAnchor,
} from "../../../../shared/components/comments/comments-pane.fixtures";
import { CommentsPaneLoadStatus } from "../../../../shared/components/comments/comments-pane-model";
import type { SessionComments } from "../../../../shared/components/comments/sessions/rendered-session-comments-sources";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { CODEX_REVIEW_SUMMARY_BODY } from "../../__tests__/pr-comment-provider-fixtures";
import {
  BranchCommentsPaneContent,
  type BranchCommentsPaneProps,
  mergeBranchComments,
} from "../branch-comments-pane";

const COMMENTS_HEADING = /^Comments/;

const BRANCH = "branch-artifact";
const SESSION = "session-a";
const SESSION_ARTIFACT = "session-a-artifact";
const SESSION_ROW = 7;
const SESSION_PASSAGE = "Ran the focused suite";

const GITHUB = githubThread("gh-1", { artifactId: BRANCH });
const BRANCH_DETAIL = makeThread({
  artifactId: BRANCH,
  id: "branch-detail-1",
  surface: CommentSurface.BranchDetail,
});
const BRANCH_TIMELINE = makeThread({
  anchor: traceAnchor("Timeline passage", { row: 2, sessionId: "elsewhere" }),
  artifactId: BRANCH,
  id: "branch-timeline-1",
  surface: CommentSurface.BranchTimeline,
});
const SESSION_THREAD = makeThread({
  anchor: traceAnchor(SESSION_PASSAGE, {
    row: SESSION_ROW,
    sessionId: SESSION,
  }),
  artifactId: SESSION_ARTIFACT,
  id: "session-thread-1",
});

const SELECTION: TraceTextAnchor = {
  endOffset: 3,
  row: SESSION_ROW,
  selectedText: "Ran",
  sessionId: SESSION,
  sourceText: "Ran",
  startOffset: 0,
  traceId: "trace-1",
  turnId: "turn-7",
};

function page(
  artifactId: string,
  threads: CommentThreadDto[]
): Promise<ArtifactCommentsResponse> {
  return Promise.resolve({
    artifactId,
    capabilities: FULL_CAPABILITIES,
    nextCursor: null,
    threads,
  });
}

function branchSource() {
  const source = fakeCommentsSource();
  source.list.mockImplementation((targetId, options = {}) => {
    if (targetId !== BRANCH) {
      return page(SESSION_ARTIFACT, [SESSION_THREAD]);
    }
    return options.surface === CommentSurface.BranchTimeline
      ? page(BRANCH, [BRANCH_TIMELINE])
      : page(BRANCH, [GITHUB, BRANCH_DETAIL, BRANCH_TIMELINE]);
  });
  source.createThread.mockImplementation((artifactId, request) =>
    Promise.resolve(
      makeThread({ anchor: request.anchor, artifactId, id: "created" })
    )
  );
  return source;
}

function renderPane(
  overrides: Partial<BranchCommentsPaneProps> = {},
  source: CommentsDataSource = branchSource()
) {
  const order: string[] = [];
  const props: BranchCommentsPaneProps = {
    activeTab: ArtifactDetailTab.Sessions,
    branchArtifactId: BRANCH,
    composerTarget: null,
    onRevealTraceAnchor: vi.fn((anchor) => order.push(`jump:${anchor.row}`)),
    renderedSessions: { coverageNote: null, sessionIds: [SESSION] },
    selectTabThenReveal: vi.fn((tab, reveal) => {
      order.push(`select:${tab}`);
      reveal();
    }),
    selectedPullRequestKey: "closedloop-ai/closedloop-ai#1",
    ...overrides,
  };
  const pane = (next: Partial<BranchCommentsPaneProps> = {}) => (
    <AppCoreStoryProviders>
      <BranchCommentsPaneContent
        {...props}
        {...next}
        dataSource={source}
        organizationId={ORG_ID}
      />
    </AppCoreStoryProviders>
  );
  const { rerender, unmount } = render(pane());
  return {
    order,
    rerender: (next: Partial<BranchCommentsPaneProps>) => rerender(pane(next)),
    source,
    unmount,
  };
}

describe("BranchCommentsPaneContent (PLN-2162 M6.2)", () => {
  afterEach(() => {
    globalThis.localStorage.clear();
  });

  it("selects the addressed thread once it is listed", async () => {
    renderPane({
      activeTab: ArtifactDetailTab.Artifact,
      addressedThreadId: BRANCH_DETAIL.id,
    });

    await waitFor(() =>
      expect(
        document.querySelector(`[data-thread-id="${BRANCH_DETAIL.id}"]`)
      ).toBeInTheDocument()
    );
    const addressed = document
      .querySelector(`[data-thread-id="${BRANCH_DETAIL.id}"]`)
      ?.querySelector('[aria-current="true"]');
    expect(addressed).not.toBeNull();
  });

  it.each([
    [ArtifactDetailTab.Artifact, BRANCH_DETAIL.id],
    [ArtifactDetailTab.Sessions, SESSION_THREAD.id],
  ])(
    "copies a thread's ?comment= link on the pane's own %s tab (ISS-15115)",
    async (activeTab, threadId) => {
      const user = userEvent.setup();
      renderPane({ activeTab });

      const card = await waitFor(() => {
        const found = document.querySelector<HTMLElement>(
          `[data-thread-id="${threadId}"]`
        );
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      await user.click(
        within(card).getByRole("button", { name: COPY_COMMENT_LINK_LABEL })
      );
      const copied = new URL(await navigator.clipboard.readText());

      expect(copied.searchParams.get(DEFAULT_TAB_PARAM)).toBe(activeTab);
      expect(copied.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe(threadId);
    }
  );

  it("marks only the addressed thread", async () => {
    renderPane({
      activeTab: ArtifactDetailTab.Artifact,
      addressedThreadId: BRANCH_DETAIL.id,
    });

    await waitFor(() =>
      expect(
        document.querySelector(`[data-thread-id="${GITHUB.id}"]`)
      ).toBeInTheDocument()
    );
    expect(
      document
        .querySelector(`[data-thread-id="${GITHUB.id}"]`)
        ?.querySelector('[aria-current="true"]')
    ).toBeNull();
  });

  it("opens a closed pane for an addressed thread without saving it open", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.BranchArtifact,
      "false"
    );
    renderPane({
      activeTab: ArtifactDetailTab.Artifact,
      addressedThreadId: BRANCH_DETAIL.id,
    });

    expect(
      await screen.findByRole("heading", { name: COMMENTS_HEADING })
    ).toBeVisible();
    await waitFor(() => expect(isMarked(BRANCH_DETAIL.id)).toBe(true));
    expect(
      globalThis.localStorage.getItem(CommentsPaneOpenKey.BranchArtifact)
    ).toBe("false");
  });

  it("leaves a pane the reader hid after an addressed reveal hidden", async () => {
    const user = userEvent.setup();
    const pane = renderPane({
      activeTab: ArtifactDetailTab.Artifact,
      addressedThreadId: BRANCH_DETAIL.id,
    });
    await user.click(
      await screen.findByRole("button", { name: "Close comments" })
    );

    pane.rerender({ selectedPullRequestKey: OTHER_PR_KEY });

    expect(
      screen.queryByRole("heading", { name: COMMENTS_HEADING })
    ).toBeNull();
  });

  it.each([ArtifactDetailTab.Details, ArtifactDetailTab.Activity])(
    "ignores an address on %s, which has no collection",
    (activeTab) => {
      globalThis.localStorage.setItem(
        CommentsPaneOpenKey.BranchArtifact,
        "false"
      );
      const pane = renderPane({
        activeTab,
        addressedThreadId: BRANCH_DETAIL.id,
      });

      pane.rerender({
        activeTab: ArtifactDetailTab.Artifact,
        addressedThreadId: null,
      });

      expect(
        screen.queryByRole("heading", { name: COMMENTS_HEADING })
      ).toBeNull();
    }
  );

  it("switches to an addressed GitHub thread's own pull request, then marks it", async () => {
    const onSelectPullRequest = vi.fn();
    render(
      <AppCoreStoryProviders>
        <SelectedPullRequestHost
          onSelectPullRequest={onSelectPullRequest}
          source={otherPullRequestSource()}
        />
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(isMarked(GITHUB_OTHER_PR.id)).toBe(true));
    expect(onSelectPullRequest).toHaveBeenCalledTimes(1);
    expect(onSelectPullRequest).toHaveBeenCalledWith({
      pullRequestNumber: OTHER_PR_NUMBER,
      repositoryFullName: PR_REPOSITORY,
    });
  });

  it("leaves the selection alone for a GitHub thread on the selected pull request", async () => {
    const onSelectPullRequest = vi.fn();
    renderPane(
      {
        activeTab: ArtifactDetailTab.Artifact,
        addressedThreadId: GITHUB_OTHER_PR.id,
        onSelectPullRequest,
        selectedPullRequestKey: OTHER_PR_KEY,
      },
      otherPullRequestSource()
    );

    await waitFor(() => expect(isMarked(GITHUB_OTHER_PR.id)).toBe(true));
    expect(onSelectPullRequest).not.toHaveBeenCalled();
  });

  it("does not switch before Branch details reports a selected pull request", async () => {
    const onSelectPullRequest = vi.fn();
    const { source } = renderPane(
      {
        activeTab: ArtifactDetailTab.Artifact,
        addressedThreadId: GITHUB_OTHER_PR.id,
        onSelectPullRequest,
        selectedPullRequestKey: null,
      },
      otherPullRequestSource()
    );

    await waitFor(() => expect(source.list).toHaveBeenCalled());
    await screen.findByText(`Body of ${BRANCH_DETAIL.id}`);
    expect(onSelectPullRequest).not.toHaveBeenCalled();
  });

  it("shows GitHub and Branch-details threads on Branch details, not the timeline's", async () => {
    renderPane({ activeTab: ArtifactDetailTab.Artifact });

    expect(
      await screen.findByText(`Body of ${BRANCH_DETAIL.id}`)
    ).toBeVisible();
    expect(
      screen.getByText("Should this guard the empty anchor case too?")
    ).toBeVisible();
    expect(screen.queryByText(`Body of ${BRANCH_TIMELINE.id}`)).toBeNull();
  });

  it("selects the Sessions tab before it scrolls to a rendered Session's thread", async () => {
    const user = userEvent.setup();
    const { order, source } = renderPane();

    await user.click(
      await screen.findByRole("button", { name: `Jump to ${SESSION_PASSAGE}` })
    );

    expect(order).toEqual([
      `select:${ArtifactDetailTab.Sessions}`,
      `jump:${SESSION_ROW}`,
    ]);
    expect(source.list).toHaveBeenCalledWith(
      BRANCH,
      expect.objectContaining({ surface: CommentSurface.BranchTimeline })
    );
    expect(source.list).toHaveBeenCalledWith(SESSION, expect.anything());
  });

  it("writes a thread on a rendered Session's selection to that Session's artifact", async () => {
    const user = userEvent.setup();
    const { source } = renderPane({
      composerTarget: {
        anchor: { id: "selection", label: "Ran", trace: SELECTION },
        target: { id: SESSION, type: CommentTargetType.Session },
      },
    });
    await screen.findByText(`Body of ${SESSION_THREAD.id}`);

    await user.type(
      screen.getByRole("textbox", { name: "Comment on Ran" }),
      "Flaky?"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(source.createThread).toHaveBeenCalledExactlyOnceWith(
        SESSION_ARTIFACT,
        expect.objectContaining({
          anchor: traceTextAnchorToCommentAnchor(SELECTION),
          body: "Flaky?",
        })
      )
    );
  });

  it("writes a thread on an unrendered Session's selection to the Branch timeline", async () => {
    const user = userEvent.setup();
    const { source } = renderPane({
      composerTarget: {
        anchor: { id: "selection", label: "Ran", trace: SELECTION },
        target: { id: BRANCH, type: CommentTargetType.Branch },
      },
    });
    await screen.findByText(`Body of ${SESSION_THREAD.id}`);

    await user.type(
      screen.getByRole("textbox", { name: "Comment on Ran" }),
      "Flaky?"
    );
    await user.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(source.createThread).toHaveBeenCalledExactlyOnceWith(
        BRANCH,
        expect.objectContaining({
          body: "Flaky?",
          surface: CommentSurface.BranchTimeline,
        })
      )
    );
  });

  it("reads at most four rendered Sessions at once and starts the next as one lands", async () => {
    const source = branchSource();
    const pending = new Map<string, () => void>();
    source.list.mockImplementation((targetId) => {
      if (targetId === BRANCH) {
        return page(BRANCH, []);
      }
      return new Promise((resolve) => {
        pending.set(targetId, () =>
          resolve({
            artifactId: `${targetId}-artifact`,
            capabilities: FULL_CAPABILITIES,
            nextCursor: null,
            threads: [],
          })
        );
      });
    });
    const sessionIds = ["s-1", "s-2", "s-3", "s-4", "s-5", "s-6"];
    renderPane(
      { renderedSessions: { coverageNote: null, sessionIds } },
      source
    );

    await waitFor(() => expect(pending.size).toBe(4));
    expect([...pending.keys()]).toEqual(["s-1", "s-2", "s-3", "s-4"]);

    pending.get("s-1")?.();
    await waitFor(() => expect(pending.has("s-5")).toBe(true));
    expect(pending.has("s-6")).toBe(false);
  });

  it("includes newly rendered Sessions while a peer read is in flight without losing existing peers", async () => {
    const source = branchSource();
    const pending = createDeferred<ArtifactCommentsResponse>();
    const waitingSession = "session-waiting";
    const newSession = "session-new";
    const waiting = makeThread({
      id: "waiting-thread",
      artifactId: "waiting-artifact",
      anchor: traceAnchor("Waiting passage", { sessionId: waitingSession }),
    });
    const added = makeThread({
      id: "new-thread",
      artifactId: "new-artifact",
      anchor: traceAnchor("New passage", { sessionId: newSession }),
    });
    source.list.mockImplementation((id) => {
      if (id === waitingSession) {
        return pending.promise;
      }
      if (id === newSession) {
        return page(added.artifactId, [added]);
      }
      return id === BRANCH
        ? page(BRANCH, [])
        : page(SESSION_ARTIFACT, [SESSION_THREAD]);
    });
    const pane = renderPane(
      {
        renderedSessions: {
          coverageNote: null,
          sessionIds: [SESSION, waitingSession],
        },
      },
      source
    );
    await screen.findByText(`Body of ${SESSION_THREAD.id}`);
    await waitFor(() =>
      expect(source.list).toHaveBeenCalledWith(
        waitingSession,
        expect.anything()
      )
    );
    pane.rerender({
      renderedSessions: {
        coverageNote: null,
        sessionIds: [SESSION, waitingSession, newSession],
      },
    });
    await screen.findByText(`Body of ${added.id}`);
    expect(screen.getByText(`Body of ${SESSION_THREAD.id}`)).toBeVisible();
    await act(async () =>
      pending.resolve(await page(waiting.artifactId, [waiting]))
    );
    await screen.findByText(`Body of ${waiting.id}`);
    expect(screen.getByText(`Body of ${added.id}`)).toBeVisible();
    expect(screen.getByText(`Body of ${SESSION_THREAD.id}`)).toBeVisible();
  });

  it.each(["non-author", "no-retry-permission"])(
    "keeps mixed-thread retry permissions and routes Session recovery to its owner (%s)",
    async (denial) => {
      const source = branchSource();
      const timeline = makeThread({
        ...BRANCH_TIMELINE,
        anchor: traceAnchor("Timeline passage", { sessionId: SESSION }),
        sync: desktopSync(CommentSyncStatus.Failed),
      });
      const session = {
        ...SESSION_THREAD,
        sync: desktopSync(CommentSyncStatus.Failed),
      };
      const denied = makeThread({
        id: "denied-session-thread",
        artifactId: SESSION_ARTIFACT,
        anchor: traceAnchor("Peer passage", { sessionId: SESSION }),
        sync: desktopSync(CommentSyncStatus.Failed),
        permissions: {
          ...session.permissions,
          canRetrySync: denial !== "no-retry-permission",
        },
        comments: [
          makeComment({
            body: "Peer comment",
            permissions: {
              ...session.comments[0].permissions,
              canEdit: denial !== "non-author",
            },
          }),
        ],
      });
      source.list.mockImplementation((id) =>
        id === BRANCH
          ? page(BRANCH, [timeline])
          : page(SESSION_ARTIFACT, [session, denied])
      );
      const recovered = {
        ...session,
        sync: desktopSync(CommentSyncStatus.Synced),
      };
      source.retrySync.mockResolvedValue(recovered);
      renderPane({}, source);
      await screen.findByText(`Body of ${session.id}`);
      await screen.findByText(`Body of ${timeline.id}`);
      await screen.findByText("Peer comment");
      expect(
        within(threadCard(timeline.id)).getByRole("button", {
          name: "Retry syncing trace note",
        })
      ).toBeVisible();
      expect(
        within(threadCard(denied.id)).queryByRole("button", {
          name: "Retry syncing trace note",
        })
      ).toBeNull();
      await userEvent.setup().click(
        within(threadCard(session.id)).getByRole("button", {
          name: "Retry syncing trace note",
        })
      );
      await waitFor(() =>
        expect(
          within(threadCard(session.id)).queryByRole("button", {
            name: "Retry syncing trace note",
          })
        ).toBeNull()
      );
      expect(source.retrySync).toHaveBeenCalledExactlyOnceWith(session.id);
      expect(
        within(threadCard(timeline.id)).getByRole("button", {
          name: "Retry syncing trace note",
        })
      ).toBeVisible();
    }
  );

  it("gives a GitHub thread its own source's capabilities: a link out and no reply", async () => {
    const { github, native } = await renderGithubDetails();

    expect(
      within(native).getByRole("button", { name: "Reply to comment" })
    ).toBeVisible();
    expect(
      within(github).queryByRole("button", { name: "Reply to comment" })
    ).toBeNull();
    expect(
      within(github)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toContain(GITHUB_MARKDOWN.provider.linkOut);
  });

  it("gives a rendered Session's thread its Session's capabilities: resolve, which the timeline's thread lacks (ISS-12516)", async () => {
    const timeline = makeThread({
      anchor: traceAnchor("Timeline passage", { row: 3, sessionId: SESSION }),
      artifactId: BRANCH,
      id: "branch-timeline-on-session",
      surface: CommentSurface.BranchTimeline,
    });
    const source = branchSource();
    source.list.mockImplementation((targetId) =>
      Promise.resolve(
        targetId === BRANCH
          ? {
              artifactId: BRANCH,
              capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
              nextCursor: null,
              threads: [timeline],
            }
          : {
              artifactId: SESSION_ARTIFACT,
              capabilities: capabilitiesFor(CommentPolicyKey.NativeSession),
              nextCursor: null,
              threads: [SESSION_THREAD],
            }
      )
    );
    renderPane({}, source);
    await screen.findByText(`Body of ${SESSION_THREAD.id}`);
    await screen.findByText(`Body of ${timeline.id}`);

    expect(
      within(threadCard(SESSION_THREAD.id)).getByRole("button", {
        name: "Resolve comment",
      })
    ).toBeVisible();
    expect(
      within(threadCard(timeline.id)).queryByRole("button", {
        name: "Resolve comment",
      })
    ).toBeNull();
  });

  it("renders a GitHub thread's body as the PR comment Markdown the legacy rail did", async () => {
    const { github } = await renderGithubDetails();

    expect(
      within(github).getByRole("link", { name: "the guide" })
    ).toHaveAttribute("href", "https://example.com/guide");
    expect(github).toHaveTextContent("const guarded = true;");
    expect(github).not.toHaveTextContent("```");
  });
  it("shows a GitHub bot comment without its hidden metadata or tag soup (ISS-12621)", async () => {
    const { github } = await renderGithubDetails(GITHUB_CODEX_SUMMARY);

    expect(within(github).getByRole("table")).toHaveTextContent(
      "2026-10-16T19:01:51.032680Z"
    );
    expect(github).toHaveTextContent("ℹ️ About Codex in GitHub");
    expect(github).not.toHaveTextContent("codex-review-state");
    expect(github).not.toHaveTextContent("commit_sha");
    expect(github).not.toHaveTextContent("relative-time");
    expect(github).not.toHaveTextContent("<details>");
    expect(github).not.toHaveTextContent("<br/>");
  });

  it("shows a failed Session read with nothing to show as the pane's failed read, and retries it", async () => {
    const user = userEvent.setup();
    const source = branchSource();
    let sessionReads = 0;
    source.list.mockImplementation((targetId) => {
      if (targetId === BRANCH) {
        return page(BRANCH, []);
      }
      sessionReads += 1;
      return Promise.reject(new Error("session read failed"));
    });
    renderPane({}, source);

    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(sessionReads).toBeGreaterThan(1));
  });

  it("renders nothing on Details or Activity", async () => {
    const { source } = renderPane({ activeTab: ArtifactDetailTab.Details });

    await waitFor(() => expect(source.list).toHaveBeenCalled());
    expect(
      screen.queryByRole("heading", { name: COMMENTS_HEADING })
    ).toBeNull();
  });

  describe("per-tab state (ISS-12300 D1/D2)", () => {
    it("hides on one tab only, and carries that to the next Branch", async () => {
      const user = userEvent.setup();
      const first = renderPane({ activeTab: ArtifactDetailTab.Artifact });
      await user.click(
        await screen.findByRole("button", { name: "Close comments" })
      );
      expect(
        globalThis.localStorage.getItem(CommentsPaneOpenKey.BranchArtifact)
      ).toBe("false");
      expect(
        globalThis.localStorage.getItem(CommentsPaneOpenKey.BranchSessions)
      ).toBeNull();
      first.unmount();

      renderPane({ activeTab: ArtifactDetailTab.Sessions });
      expect(
        await screen.findByRole("heading", { name: COMMENTS_HEADING })
      ).toBeVisible();
      cleanup();

      const { source } = renderPane({
        activeTab: ArtifactDetailTab.Artifact,
        branchArtifactId: "another-branch",
      });
      await waitFor(() =>
        expect(source.list).not.toHaveBeenCalledWith(
          "another-branch",
          expect.anything()
        )
      );
      expect(
        screen.queryByRole("heading", { name: COMMENTS_HEADING })
      ).toBeNull();
    });

    it("ends a transient reveal with its Branch and keeps the saved hidden pane", async () => {
      globalThis.localStorage.setItem(
        CommentsPaneOpenKey.BranchSessions,
        "false"
      );
      const pane = renderPane({ activeTab: ArtifactDetailTab.Sessions });
      expect(
        screen.queryByRole("heading", { name: COMMENTS_HEADING })
      ).toBeNull();

      act(() =>
        showCommentsPaneTransiently(CommentsPaneOpenKey.BranchSessions)
      );
      expect(
        await screen.findByRole("heading", { name: COMMENTS_HEADING })
      ).toBeVisible();

      pane.rerender({ branchArtifactId: "another-branch" });
      expect(
        screen.queryByRole("heading", { name: COMMENTS_HEADING })
      ).toBeNull();
      expect(
        globalThis.localStorage.getItem(CommentsPaneOpenKey.BranchSessions)
      ).toBe("false");
    });

    it("keeps a width per tab", async () => {
      const first = renderPane({ activeTab: ArtifactDetailTab.Sessions });
      fireEvent.keyDown(
        await screen.findByRole("separator", { name: RESIZE }),
        { key: "End" }
      );
      expect(
        globalThis.localStorage.getItem(CommentsPaneWidthKey.BranchSessions)
      ).toBe("560");
      first.unmount();

      renderPane({ activeTab: ArtifactDetailTab.Artifact });
      expect(
        await screen.findByRole("separator", { name: RESIZE })
      ).toHaveAttribute("aria-valuenow", String(DEFAULT_COMMENTS_WIDTH));
      expect(
        globalThis.localStorage.getItem(CommentsPaneWidthKey.BranchArtifact)
      ).toBeNull();
    });
  });
});

const RESIZE = "Resize comments rail";

describe("mergeBranchComments", () => {
  const branch = {
    loadState: { status: CommentsPaneLoadStatus.Ready },
    pendingDraftKeys: [],
    threads: [BRANCH_TIMELINE],
  } as const;
  const session = (
    status: CommentsPaneLoadStatus,
    threads: CommentThreadDto[] = []
  ): SessionComments => ({
    capabilities: null,
    pendingDraftKeys: [],
    retry: vi.fn(),
    status,
    threads,
    writes: fakeWrites(),
    attachmentPreviewUrl: vi.fn(),
  });

  it("is partial, never empty, while a rendered Session's read has not landed", () => {
    expect(
      mergeBranchComments({
        branch,
        hasArtifact: true,
        scope: "sessions",
        sessionCount: 2,
        sessions: [session(CommentsPaneLoadStatus.Ready, [SESSION_THREAD])],
      })
    ).toEqual({
      pendingDraftKeys: [],
      status: CommentsPaneLoadStatus.Partial,
      threads: [BRANCH_TIMELINE, SESSION_THREAD],
    });
    expect(
      mergeBranchComments({
        branch,
        hasArtifact: true,
        scope: "sessions",
        sessionCount: 1,
        sessions: [session(CommentsPaneLoadStatus.Error)],
      }).status
    ).toBe(CommentsPaneLoadStatus.Partial);
  });

  it("is the failed read, not a blank list, once every read has landed with one failed and nothing to show", () => {
    const empty = { ...branch, threads: [] };
    expect(
      mergeBranchComments({
        branch: empty,
        hasArtifact: true,
        scope: "sessions",
        sessionCount: 2,
        sessions: [
          session(CommentsPaneLoadStatus.Error),
          session(CommentsPaneLoadStatus.Ready),
        ],
      }).status
    ).toBe(CommentsPaneLoadStatus.Error);
    expect(
      mergeBranchComments({
        branch: empty,
        hasArtifact: true,
        scope: "sessions",
        sessionCount: 2,
        sessions: [
          session(CommentsPaneLoadStatus.Error),
          session(CommentsPaneLoadStatus.Loading),
        ],
      }).status
    ).toBe(CommentsPaneLoadStatus.Partial);
  });

  it("is an error, not an empty list, for a Branch with no artifact to address", () => {
    expect(
      mergeBranchComments({
        branch,
        hasArtifact: false,
        scope: "details",
        sessionCount: 0,
        sessions: [],
      }).status
    ).toBe(CommentsPaneLoadStatus.Error);
  });
});

const GITHUB_MARKDOWN = githubThread("gh-md", {
  artifactId: BRANCH,
  comments: [
    makeComment({
      body: "See [the guide](https://example.com/guide)\n\n```ts\nconst guarded = true;\n```",
      permissions: NO_PERMISSIONS,
      threadId: "gh-md",
    }),
  ],
});

const GITHUB_CODEX_SUMMARY = githubThread("gh-codex", {
  artifactId: BRANCH,
  comments: [
    makeComment({
      body: CODEX_REVIEW_SUMMARY_BODY,
      permissions: NO_PERMISSIONS,
      threadId: "gh-codex",
    }),
  ],
});

async function renderGithubDetails(githubThreadUnderTest = GITHUB_MARKDOWN) {
  const source = branchSource();
  source.list.mockImplementation(() =>
    Promise.resolve({
      artifactId: BRANCH,
      capabilities: capabilitiesFor(CommentPolicyKey.NativeBranch),
      nextCursor: null,
      threads: [githubThreadUnderTest, BRANCH_DETAIL],
    })
  );
  renderPane({ activeTab: ArtifactDetailTab.Artifact }, source);
  await screen.findByText(`Body of ${BRANCH_DETAIL.id}`);
  return {
    github: threadCard(githubThreadUnderTest.id),
    native: threadCard(BRANCH_DETAIL.id),
  };
}

function threadCard(id: string): HTMLElement {
  const element = globalThis.document.querySelector<HTMLElement>(
    `[data-thread-id="${id}"]`
  );
  if (!element) {
    throw new Error(`No card for ${id}`);
  }
  return element;
}

function fakeWrites(): SessionComments["writes"] {
  const write = () => Promise.resolve();
  return {
    onCreateThread: write,
    onDelete: write,
    onEdit: write,
    onReopen: write,
    onReply: write,
    onResolve: write,
    onRetrySync: write,
  };
}

const PR_REPOSITORY = "closedloop-ai/closedloop-ai";
const OTHER_PR_NUMBER = 2;
const OTHER_PR_KEY = `${PR_REPOSITORY}#${OTHER_PR_NUMBER}`;
const GITHUB_OTHER_PR = githubThread("gh-other-pr", {
  artifactId: BRANCH,
  provider: {
    pullRequestNumber: OTHER_PR_NUMBER,
    repositoryFullName: PR_REPOSITORY,
  },
});

const noop = () => undefined;

function isMarked(threadId: string): boolean {
  return (
    document
      .querySelector(`[data-thread-id="${threadId}"]`)
      ?.querySelector('[aria-current="true"]') != null
  );
}

function otherPullRequestSource() {
  const source = fakeCommentsSource();
  source.list.mockImplementation(() =>
    page(BRANCH, [GITHUB_OTHER_PR, BRANCH_DETAIL])
  );
  return source;
}

function SelectedPullRequestHost({
  onSelectPullRequest,
  source,
}: {
  onSelectPullRequest: (selection: BranchSelectedPullRequestIdentity) => void;
  source: CommentsDataSource;
}) {
  const [selectedPullRequestKey, setSelectedPullRequestKey] = useState(
    `${PR_REPOSITORY}#1`
  );
  return (
    <BranchCommentsPaneContent
      activeTab={ArtifactDetailTab.Artifact}
      addressedThreadId={GITHUB_OTHER_PR.id}
      branchArtifactId={BRANCH}
      composerTarget={null}
      dataSource={source}
      onRevealTraceAnchor={noop}
      onSelectPullRequest={(selection) => {
        onSelectPullRequest(selection);
        setSelectedPullRequestKey(
          `${selection.repositoryFullName}#${selection.pullRequestNumber}`
        );
      }}
      organizationId={ORG_ID}
      renderedSessions={{ coverageNote: null, sessionIds: [] }}
      selectedPullRequestKey={selectedPullRequestKey}
      selectTabThenReveal={noop}
    />
  );
}
