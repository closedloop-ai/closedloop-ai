import { BranchDataState } from "@repo/api/src/types/branch";
import {
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import {
  CommentsPaneOpenKey,
  useEndCommentsPaneTransient,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createRef, useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BranchDetailErrorKind } from "../../lib/branch-detail-error";
import { BranchRefreshState } from "../branch-refresh-status";
import { BranchShellView } from "../branch-shell-view";
import { populatedDetail } from "../branch-story-metric-fixtures";
import { branchTimelineCommentTarget } from "../comments/branch-comments-model";
import type { BranchCommentsPaneProps } from "../comments/branch-comments-pane";

const {
  readDetailsProps,
  readWorkspaceProps,
  readPanelProps,
  readActivityProps,
  readPaneProps,
  readTraceOptions,
  readRenderedEvent,
  onReady,
  selectTabThenReveal,
  trace,
  route,
} = vi.hoisted(() => ({
  readDetailsProps: vi.fn(),
  readWorkspaceProps: vi.fn(),
  readPanelProps: vi.fn(),
  readActivityProps: vi.fn(),
  readPaneProps: vi.fn(),
  readTraceOptions: vi.fn(),
  readRenderedEvent: vi.fn(),
  onReady: vi.fn(),
  selectTabThenReveal: vi.fn(),
  trace: {
    data: undefined as unknown,
    isLoading: false,
    loadMore: vi.fn(),
    retryPage: vi.fn(),
    isFetchNextPageError: true,
    isFetchingNextPage: false,
    hasNextPage: true,
  },
  route: {
    listeners: new Set<() => void>(),
    tab: "artifact" as ArtifactDetailTab,
  },
}));

vi.mock("../comments/branch-comments-pane", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../comments/branch-comments-pane")
  >()),
  BranchCommentsPane: (props: BranchCommentsPaneProps) => {
    readPaneProps(props);
    return null;
  },
}));

vi.mock("../detail/branch-selected-pull-request-workspace", () => ({
  BranchSelectedPullRequestWorkspace: (props: Record<string, unknown>) => {
    readWorkspaceProps(props);
    return <input aria-label="Retained Artifact draft" defaultValue="" />;
  },
}));
vi.mock("../branch-shell-collaborators", () => ({
  BranchShellCollaborators: ({ branchId }: { branchId: string }) => (
    <span>Header collaborators for {branchId}</span>
  ),
}));
vi.mock("../branch-shell-details", () => ({
  BranchShellDetails: (props: Record<string, unknown>) => {
    readDetailsProps(props);
    return <span>Production Details with collaborators</span>;
  },
}));
vi.mock("@repo/app/shared/components/sessions-timeline/timeline-panel", () => ({
  SessionsTimelinePanel: (props: Record<string, unknown>) => {
    readPanelProps(props);
    return <span>Production Sessions</span>;
  },
}));
vi.mock("../detail/branch-shell-activity", () => ({
  BranchShellActivity: (props: Record<string, unknown>) => {
    readActivityProps(props);
    return <span>Production Activity</span>;
  },
}));
vi.mock("../../hooks/use-branch-trace-pages", () => ({
  useBranchTracePages: (_id: string, options?: { enabled?: boolean }) => {
    readTraceOptions(options);
    return trace;
  },
}));
vi.mock("@repo/app/shared/observability/surface-analytics-context", () => ({
  useSharedComponentRenderedEvent: (component: string) => {
    readRenderedEvent(component);
  },
}));
vi.mock(
  "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route",
  () => ({
    useArtifactDetailTabRoute: () => {
      const activeTab = useSyncExternalStore(
        (listener) => {
          route.listeners.add(listener);
          return () => route.listeners.delete(listener);
        },
        () => route.tab
      );
      const setActiveTab = (tab: ArtifactDetailTab) => {
        route.tab = tab;
        for (const listener of route.listeners) {
          listener();
        }
      };
      return {
        activeTab,
        setActiveTab,
        onActivePanelReady: onReady,
        selectTabThenReveal,
      };
    },
  })
);

const STALE_NOTICE_TITLE = "Latest branch details unavailable";

const DETAILS_WITH_COLLABORATORS = "Production Details with collaborators";

const select = (name: string) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), {
    button: 0,
    ctrlKey: false,
  });

describe("BranchShellView", () => {
  afterEach(() => {
    route.tab = ArtifactDetailTab.Artifact;
    globalThis.localStorage.clear();
    renderHook(() => {
      useEndCommentsPaneTransient(ARTIFACT_OPEN, null);
      useEndCommentsPaneTransient(SESSIONS_OPEN, null);
    }).unmount();
  });

  it("renders the four approved tabs in order", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Artifact",
      "Sessions",
      "Details",
      "Activity",
    ]);
  });

  it("hands Details the host's session route, so linked session rows open (PLN-2175 M3)", () => {
    route.tab = ArtifactDetailTab.Details;
    const getSessionHref = (id: string) => `/sessions/${id}`;
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        getSessionHref={getSessionHref}
        isError={false}
        isLoading={false}
      />
    );

    expect(readDetailsProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ getSessionHref })
    );
  });

  it("puts today's Branch details content on Artifact and keeps it mounted across tabs", async () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.queryByText("Production properties")).not.toBeInTheDocument();
    const draft = screen.getByRole("textbox", {
      name: "Retained Artifact draft",
    });
    fireEvent.change(draft, { target: { value: "Draft in progress" } });

    select("Details");
    expect(screen.getByText(DETAILS_WITH_COLLABORATORS)).toBeInTheDocument();
    expect(draft).toBeInTheDocument();
    expect(draft).not.toBeVisible();

    select("Artifact");
    expect(draft).toHaveValue("Draft in progress");
    await waitFor(() => expect(onReady).toHaveBeenCalled());
  });

  it("mounts the live Activity panel for this branch instead of the unsupported state", () => {
    const detail = { ...populatedDetail(), id: "b-artifact-1" };
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={detail}
        isError={false}
        isLoading={false}
      />
    );
    select("Activity");
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Production Activity")).toBeInTheDocument();
    expect(panel.queryByText("Unavailable")).not.toBeInTheDocument();
    expect(readActivityProps).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: detail.id })
    );
  });

  it("holds the Activity read until Activity is the active tab", () => {
    readActivityProps.mockClear();
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );

    expect(readActivityProps).not.toHaveBeenCalled();
  });

  it("owns the trace read and hands the Sessions panel its data as props", () => {
    const data = { sessions: [] };
    trace.data = data;
    trace.isLoading = false;
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    select("Sessions");
    expect(screen.getByText("Production Sessions")).toBeInTheDocument();
    expect(readPanelProps).toHaveBeenCalledWith(
      expect.objectContaining({
        trace: {
          data,
          isLoading: false,
          loadMore: trace.loadMore,
          retryPage: trace.retryPage,
          isRetrying: false,
          hasMore: true,
        },
      })
    );
  });

  it("hands the Sessions panel the Branch timeline as its fallback comment target", () => {
    const detail = populatedDetail();
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={detail}
        isError={false}
        isLoading={false}
      />
    );
    select("Sessions");

    expect(readPanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fallbackCommentTarget: branchTimelineCommentTarget(detail.id),
        onComposerTargetChange: expect.any(Function),
      })
    );
  });

  it("holds the trace read until Sessions is the active tab", () => {
    readTraceOptions.mockClear();
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(readTraceOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );

    select("Sessions");
    expect(readTraceOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
  });

  it("keeps the Branch detail page's own mount event", () => {
    readRenderedEvent.mockClear();
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(readRenderedEvent).toHaveBeenCalledWith(
      SharedAnalyticsComponent.BranchDetailPage
    );
  });

  it("keeps the backfill alert as page chrome, on every tab", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
        refreshState={BranchRefreshState.Error}
      />
    );
    for (const tab of ["Details", "Sessions", "Activity"]) {
      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent(STALE_NOTICE_TITLE);
      select(tab);
    }
    const onActivity = screen.getAllByRole("alert");
    expect(onActivity).toHaveLength(1);
    expect(onActivity[0]).toHaveTextContent(STALE_NOTICE_TITLE);
    expect(
      within(screen.getByRole("tabpanel")).getByText("Production Activity")
    ).toBeInTheDocument();
  });

  it("gives the page its only heading", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(populatedDetail().branchName);
  });

  it("puts only Artifact on the framed canvas card; Details, Activity and Sessions are flat (Nerys Applethwaite, 2026-11-30)", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    const card = (tab: string, label: string) =>
      within(screen.getByRole("tabpanel", { name: tab })).getByRole("region", {
        name: label,
      });
    const artifact = card("Artifact", "Branch");
    expect(artifact).toHaveAttribute("data-artifact-frame", "framed");
    expect(
      within(artifact).getByRole("textbox", { name: "Retained Artifact draft" })
    ).toBeInTheDocument();

    select("Details");
    const details = card("Details", "Branch details");
    expect(details).not.toHaveAttribute("data-artifact-frame");
    expect(within(details).getByText(DETAILS_WITH_COLLABORATORS)).toBeVisible();

    select("Activity");
    const activity = card("Activity", "Branch activity");
    expect(activity).not.toHaveAttribute("data-artifact-frame");
    expect(within(activity).getByText("Production Activity")).toBeVisible();

    select("Sessions");
    const sessions = screen.getByRole("tabpanel", { name: "Sessions" });
    expect(
      sessions.querySelector(`.${CSS.escape("overflow-hidden")}`)
    ).not.toBeNull();
    expect(sessions.querySelector("[data-artifact-frame]")).toBeNull();
  });

  it("shows collaborators in the header on every tab, and in Details too", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(
      screen.getByText(`Header collaborators for ${populatedDetail().id}`)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(DETAILS_WITH_COLLABORATORS)
    ).not.toBeInTheDocument();

    select("Details");
    expect(
      screen.getByText(`Header collaborators for ${populatedDetail().id}`)
    ).toBeInTheDocument();
    expect(screen.getByText(DETAILS_WITH_COLLABORATORS)).toBeInTheDocument();
  });

  it.each([BranchDataState.AwaitingSync, BranchDataState.NotPresent])(
    "renders the existing %s state instead of showing tabs",
    (dataState) => {
      render(
        <BranchShellView
          backHref="/branches"
          branchId="b-1"
          detail={{ ...populatedDetail(), dataState }}
          isError={false}
          isLoading={false}
        />
      );
      const title =
        dataState === BranchDataState.AwaitingSync
          ? "Branch sync in progress"
          : "Branch no longer present";
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryAllByRole("tab")).toHaveLength(0);
    }
  );

  it.each([BranchDataState.AwaitingSync, BranchDataState.NotPresent])(
    "keeps the backfill alert above the %s state",
    (dataState) => {
      render(
        <BranchShellView
          backHref="/branches"
          branchId="b-1"
          detail={{ ...populatedDetail(), dataState }}
          isError={false}
          isLoading={false}
          refreshState={BranchRefreshState.Error}
        />
      );
      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent(STALE_NOTICE_TITLE);
    }
  );

  it("keeps rendering the tabs for a branch with no sessions", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={{
          ...populatedDetail(),
          dataState: BranchDataState.NoSessions,
        }}
        isError={false}
        isLoading={false}
      />
    );
    expect(screen.getAllByRole("tab")).toHaveLength(4);
  });

  it("owns the selected pull request so it scopes the Artifact panel", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    expect(readWorkspaceProps).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: "b-1", selection: null })
    );
  });

  it("resets Branch-owned selection, draft, trace anchor and comments scope on mounted navigation without replacing the URL tab", () => {
    const props = {
      backHref: "/branches",
      branchId: "branch-a",
      detail: { ...populatedDetail(), id: "branch-a" },
      isError: false,
      isLoading: false,
    };
    const view = render(<BranchShellView {...props} />);
    const draft = screen.getByRole("textbox", {
      name: "Retained Artifact draft",
    });
    fireEvent.change(draft, { target: { value: "First Branch draft" } });
    const pane = (): BranchCommentsPaneProps =>
      readPaneProps.mock.lastCall?.[0];
    const onSelectPullRequest = pane().onSelectPullRequest;
    if (!onSelectPullRequest) {
      throw new Error(
        "The Branch pane did not receive the PR selection action"
      );
    }
    act(() =>
      onSelectPullRequest({
        repositoryFullName: "owner/repo",
        pullRequestNumber: 7,
      })
    );
    act(() =>
      readWorkspaceProps.mock.lastCall?.[0].onCommentsContextChange({
        pullRequestKey: "owner/repo#7",
      })
    );
    select("Sessions");
    const panel = () => readPanelProps.mock.lastCall?.[0];
    act(() =>
      panel().onRenderedSessionsChange({
        coverageNote: "Partial",
        sessionIds: ["s-1"],
      })
    );
    act(() =>
      panel().onComposerTargetChange({
        anchor: { id: "first-anchor", label: "ok", trace: JUMP_ANCHOR },
        target: { id: "s-1", type: CommentTargetType.Session },
      })
    );
    act(() => pane().onRevealTraceAnchor(JUMP_ANCHOR));
    expect(panel().pendingJumpAnchor).toBe(JUMP_ANCHOR);
    expect(pane().composerTarget).not.toBeNull();

    view.rerender(
      <BranchShellView
        {...props}
        branchId="branch-b"
        detail={{ ...props.detail, id: "branch-b" }}
      />
    );
    expect(screen.getByRole("tab", { name: "Sessions" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(pane().composerTarget).toBeNull();
    expect(pane().selectedPullRequestKey).toBeNull();
    expect(pane().renderedSessions.sessionIds).toEqual([]);
    expect(panel().pendingJumpAnchor).toBeNull();
    select("Artifact");
    expect(
      screen.getByRole("textbox", { name: "Retained Artifact draft" })
    ).not.toBe(draft);
    expect(
      screen.getByRole("textbox", { name: "Retained Artifact draft" })
    ).toHaveValue("");
    expect(readWorkspaceProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        branchId: "branch-b",
        selection: null,
      })
    );
  });

  it.each([
    { isLoading: true, isError: false },
    { isLoading: false, isError: true },
    {
      isLoading: false,
      isError: true,
      errorKind: BranchDetailErrorKind.NotPresent,
    },
    {
      isLoading: false,
      isError: false,
      detail: { ...populatedDetail(), dataState: BranchDataState.AwaitingSync },
    },
    {
      isLoading: false,
      isError: false,
      detail: { ...populatedDetail(), dataState: BranchDataState.NotPresent },
    },
  ])(
    "retains one mount analytics registration on the fallback path %#",
    (props) => {
      readRenderedEvent.mockClear();
      render(
        <AppCoreStoryProviders>
          <BranchShellView {...props} backHref="/branches" branchId="b-1" />
        </AppCoreStoryProviders>
      );
      expect(readRenderedEvent).toHaveBeenCalledExactlyOnceWith(
        SharedAnalyticsComponent.BranchDetailPage
      );
    }
  );

  it("mounts the comments pane on the Branch artifact, returning focus to the host's toggle", () => {
    const toggleRef = createRef<HTMLButtonElement>();
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        commentsControl={{ onOpenChange: vi.fn(), open: true, toggleRef }}
        detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
        isError={false}
        isLoading={false}
      />
    );
    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeTab: ArtifactDetailTab.Artifact,
        branchArtifactId: BRANCH_ARTIFACT_ID,
        selectTabThenReveal,
      })
    );
    expect(readPaneProps.mock.lastCall?.[0].returnFocusRef).toBe(toggleRef);
    expect(screen.queryByRole("button", { name: HIDE_COMMENTS })).toBeNull();

    select("Sessions");
    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ activeTab: ArtifactDetailTab.Sessions })
    );
  });

  it("hands the pane the thread a `?comment=` link addressed", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
        isError={false}
        isLoading={false}
        selectedThreadId="thread-7"
      />
    );

    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addressedThreadId: "thread-7" })
    );
  });

  it("hands the pane no address when the URL names none", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
        isError={false}
        isLoading={false}
      />
    );

    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addressedThreadId: undefined })
    );
  });

  it("lets the pane select the pull request the Artifact canvas shows", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
        isError={false}
        isLoading={false}
      />
    );
    const selection = {
      pullRequestNumber: 2,
      repositoryFullName: "closedloop-ai/closedloop-ai",
    };

    act(() => readPaneProps.mock.lastCall?.[0].onSelectPullRequest(selection));

    expect(readWorkspaceProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ selection })
    );
  });

  it("hands the pane the timeline's Sessions, selection and selected PR, and the timeline its jump", () => {
    globalThis.localStorage.setItem(SESSIONS_OPEN, "false");
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    const pane = (): BranchCommentsPaneProps =>
      readPaneProps.mock.lastCall?.[0];
    act(() =>
      readWorkspaceProps.mock.lastCall?.[0].onCommentsContextChange({
        error: false,
        loading: false,
        pullRequestKey: "closedloop-ai/closedloop-ai#7",
      })
    );
    expect(pane().selectedPullRequestKey).toBe("closedloop-ai/closedloop-ai#7");

    select("Sessions");
    expect(screen.getByRole("button", { name: SHOW_COMMENTS })).toBeVisible();
    const panel = () => readPanelProps.mock.lastCall?.[0];
    const rendered = { coverageNote: "Partial", sessionIds: ["s-1"] };
    act(() => panel().onRenderedSessionsChange(rendered));
    expect(pane().renderedSessions).toEqual(rendered);

    const target = {
      anchor: { id: "a", label: "ok", trace: JUMP_ANCHOR },
      target: { id: "s-1", type: CommentTargetType.Session },
    };
    act(() => panel().onComposerTargetChange(target));
    expect(pane().composerTarget).toBe(target);
    expect(screen.getByRole("button", { name: HIDE_COMMENTS })).toBeVisible();
    expect(globalThis.localStorage.getItem(SESSIONS_OPEN)).toBe("false");

    act(() => pane().onRevealTraceAnchor(JUMP_ANCHOR));
    expect(panel().pendingJumpAnchor).toBe(JUMP_ANCHOR);
  });

  it("carries its own per-tab comments toggle where the host has none, and none on Details or Activity", () => {
    render(
      <BranchShellView
        backHref="/branches"
        branchId="b-1"
        detail={populatedDetail()}
        isError={false}
        isLoading={false}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: HIDE_COMMENTS }));
    expect(screen.getByRole("button", { name: SHOW_COMMENTS })).toBeVisible();
    expect(globalThis.localStorage.getItem(ARTIFACT_OPEN)).toBe("false");

    select("Sessions");
    expect(screen.getByRole("button", { name: HIDE_COMMENTS })).toBeVisible();
    for (const tab of ["Details", "Activity"]) {
      select(tab);
      expect(screen.queryByRole("button", { name: SHOW_COMMENTS })).toBeNull();
      expect(screen.queryByRole("button", { name: HIDE_COMMENTS })).toBeNull();
    }
  });
});

const ARTIFACT_OPEN = CommentsPaneOpenKey.BranchArtifact;
const SESSIONS_OPEN = CommentsPaneOpenKey.BranchSessions;

const BRANCH_ARTIFACT_ID = "branch-artifact-1";
const SHOW_COMMENTS = "Show comments rail";
const HIDE_COMMENTS = "Hide comments rail";
const JUMP_ANCHOR: TraceTextAnchor = {
  endOffset: 2,
  row: 11,
  selectedText: "ok",
  sessionId: "s-1",
  sourceText: "ok",
  startOffset: 0,
  traceId: "trace",
  turnId: "turn-11",
};
