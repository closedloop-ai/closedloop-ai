import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { CommentSurface } from "@repo/api/src/types/comment";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import type { ArtifactCommentAddress } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { isRecord } from "@repo/lib/harness/type-guards";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SESSION_DETAIL_LOADING_LABEL } from "../../../lib/session-detail-slots";
import {
  createAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "../agent-session-detail-fixtures";
import { SessionDetailErrorKind } from "../agent-session-detail-states";
import { AgentSessionShellView } from "../agent-session-shell-view";
import type { SessionCommentsPaneProps } from "../session-comments-pane";
import type { SessionDetailWorkspace } from "../session-detail-workspace";
import type { SessionShellDetailsProps } from "../session-shell-details";

const {
  readDetailProps,
  readPaneProps,
  readActivityProps,
  readShellDetailsProps,
  readRenderedEvent,
  onReady,
  replace,
  query,
  selectTabThenReveal,
} = vi.hoisted(() => ({
  readDetailProps: vi.fn(),
  readPaneProps: vi.fn(),
  readActivityProps: vi.fn(),
  readShellDetailsProps: vi.fn(),
  readRenderedEvent: vi.fn(),
  onReady: vi.fn(),
  replace: vi.fn(),
  query: { value: "" },
  selectTabThenReveal: vi.fn(),
}));

vi.mock("@repo/app/shared/observability/surface-analytics-context", () => ({
  useSharedComponentRenderedEvent: (component: string) =>
    readRenderedEvent(component),
}));

vi.mock("../use-addressed-trace-reveal", () => ({
  useAddressedTraceReveal: vi.fn(),
}));

vi.mock("../session-comments-pane", () => ({
  SessionCommentsPane: (props: SessionCommentsPaneProps) => {
    readPaneProps(props);
    return null;
  },
}));

vi.mock("../session-detail-workspace", () => ({
  SessionDetailWorkspace: (
    props: ComponentProps<typeof SessionDetailWorkspace>
  ) => {
    readDetailProps(props);
    return (
      <input
        aria-label="Retained Artifact draft"
        defaultValue={props.session?.id ?? "Absent session"}
      />
    );
  },
}));

vi.mock("../session-shell-details", () => ({
  SessionShellDetails: (props: SessionShellDetailsProps) => {
    readShellDetailsProps(props);
    return <span>Production Details</span>;
  },
  SessionShellCollaborators: () => <span>Production collaborators</span>,
}));

vi.mock("../session-shell-activity", () => ({
  SessionShellActivity: (props: {
    buildCommentHref: (threadId: string) => string;
    sessionId: string;
  }) => {
    readActivityProps(props);
    return <span>Production activity for {props.sessionId}</span>;
  },
}));

vi.mock(
  "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route",
  () => ({
    useArtifactDetailTabRoute: () => {
      const [activeTab, setActiveTab] = useState<ArtifactDetailTab>(
        ArtifactDetailTab.Sessions
      );
      return {
        activeTab,
        setActiveTab,
        onActivePanelReady: onReady,
        selectTabThenReveal,
      };
    },
  })
);

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(query.value),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ replace }),
}));
vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/sessions/test",
}));

describe("AgentSessionShellView", () => {
  it("maps the existing view into Session and retains its state across tabs", async () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Session",
      "Details",
      "Activity",
    ]);
    const artifactDraft = screen.getByRole("textbox", {
      name: "Retained Artifact draft",
    });
    fireEvent.change(artifactDraft, { target: { value: "Draft in progress" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByText("Production Details")).toBeInTheDocument();
    expect(artifactDraft).toBeInTheDocument();
    expect(artifactDraft).not.toBeVisible();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      screen.getByText(
        `Production activity for ${populatedAgentSessionDetailFixture.id}`
      )
    ).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Session" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByRole("textbox")).toBe(artifactDraft);
    expect(artifactDraft).toHaveValue("Draft in progress");
    await waitFor(() =>
      expect(onReady).toHaveBeenLastCalledWith(ArtifactDetailTab.Sessions)
    );
  });

  it("puts only the Session tab on the framed canvas card; Details and Activity are flat (Nerys Applethwaite, 2026-11-30)", () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    const body = (tab: string, label: string) =>
      within(screen.getByRole("tabpanel", { name: tab })).getByRole("region", {
        name: label,
      });
    const session = body("Session", "Session");
    expect(session).toHaveAttribute("data-artifact-frame", "framed");
    expect(
      within(session).getByRole("textbox", { name: "Retained Artifact draft" })
    ).toBeInTheDocument();
    expect(session.firstElementChild).toHaveClass("flex-1", "min-h-0");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const details = body("Details", "Session details");
    expect(details).not.toHaveAttribute("data-artifact-frame");
    expect(within(details).getByText("Production Details")).toBeVisible();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), {
      button: 0,
      ctrlKey: false,
    });
    const activity = body("Activity", "Session activity");
    expect(activity).not.toHaveAttribute("data-artifact-frame");
    expect(
      within(activity).getByText(
        `Production activity for ${populatedAgentSessionDetailFixture.id}`
      )
    ).toBeVisible();
  });

  it("hands the Activity panel a link to the comment's rail tab", () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), {
      button: 0,
      ctrlKey: false,
    });

    expect(commentHrefBuilder()({ surface: null, threadId: "c-1" })).toBe(
      `/sessions/test?tab=${ArtifactDetailTab.Sessions}&comment=c-1`
    );
    expect(
      commentHrefBuilder()({
        surface: CommentSurface.BranchTimeline,
        threadId: "c-1",
      })
    ).toBe(`/sessions/test?tab=${ArtifactDetailTab.Sessions}&comment=c-1`);
  });

  it("forwards the addressed thread only while the rail's tab is active", () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        selectedThreadId="thread-1"
        session={populatedAgentSessionDetailFixture}
      />
    );
    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addressedThreadId: "thread-1" })
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addressedThreadId: null })
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Session" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(readPaneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ addressedThreadId: "thread-1" })
    );
  });

  it("forwards existing routing, transcript, availability and comment inputs", () => {
    const buildTranscriptFileHref = (file: string) =>
      `/sessions/test?file=${file}`;
    const detailProps = {
      backHref: "/sessions",
      isLoading: false,
      session: populatedAgentSessionDetailFixture,
      transcriptFileKey: "subagent:child",
      transcriptNeverExpected: true,
      buildTranscriptFileHref,
      artifactHrefPending: true,
    };
    render(<AgentSessionShellView {...detailProps} />);
    expect(readDetailProps).toHaveBeenLastCalledWith({
      buildTranscriptFileHref,
      session: detailProps.session,
      transcriptFileKey: detailProps.transcriptFileKey,
      transcriptNeverExpected: true,
      invocationAnchor: undefined,
      titleActions: undefined,
      traceCommentsHost: expect.objectContaining({ highlightAnchor: null }),
    });
  });

  it("resolves the Details tab's never-expected answer rather than forwarding the shell's (ISS-12269)", () => {
    const fullLevelSession = createAgentSessionDetailFixture({
      dataSyncLevel: DataSyncLevel.Full,
    });
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={fullLevelSession}
        transcriptNeverExpected
      />
    );
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });

    expect(readShellDetailsProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptNeverExpected: false })
    );
  });

  it("keeps the shell's own never-expected answer when no level was served (ISS-12269)", () => {
    expect(populatedAgentSessionDetailFixture.dataSyncLevel).toBeUndefined();
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
        transcriptNeverExpected
      />
    );
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });

    expect(readShellDetailsProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ transcriptNeverExpected: true })
    );
  });

  it("mounts the comments pane in place of the legacy rail, on the Session tab", () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    const pane = (): SessionCommentsPaneProps =>
      readPaneProps.mock.lastCall?.[0];
    const host = () => readDetailProps.mock.lastCall?.[0].traceCommentsHost;
    expect(pane()).toEqual(
      expect.objectContaining({
        selectTabThenReveal,
        sessionId: populatedAgentSessionDetailFixture.id,
        traceSelection: null,
        visible: true,
      })
    );
    expect(pane().traceJump).toBe(host().jumpToRowRef);

    const selection: TraceTextAnchor = {
      endOffset: 2,
      row: 5,
      selectedText: "ok",
      sourceText: "ok",
      startOffset: 0,
      traceId: "trace",
      turnId: "turn-5",
    };
    act(() => host().onTraceSelectionChange(selection));
    expect(pane().traceSelection).toBe(selection);
    expect(host().highlightAnchor).toBe(selection);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(pane().visible).toBe(false);
  });

  it("spends the trace selection on a reveal or a posted thread, so the highlight follows the reveal", () => {
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    const pane = (): SessionCommentsPaneProps =>
      readPaneProps.mock.lastCall?.[0];
    const host = () => readDetailProps.mock.lastCall?.[0].traceCommentsHost;
    const passage = (row: number): TraceTextAnchor => ({
      endOffset: 2,
      row,
      selectedText: "ok",
      sourceText: "ok",
      startOffset: 0,
      traceId: "trace",
      turnId: `turn-${row}`,
    });
    const selected = passage(5);
    const revealed = passage(9);

    act(() => host().onTraceSelectionChange(selected));
    act(() => pane().onRevealedAnchorChange(revealed));
    expect(host().highlightAnchor).toBe(revealed);
    expect(pane().traceSelection).toBeNull();

    act(() => host().onTraceSelectionChange(selected));
    expect(host().highlightAnchor).toBe(selected);
    act(() => pane().onTraceSelectionUsed());
    expect(pane().traceSelection).toBeNull();
    expect(host().highlightAnchor).toBe(revealed);
  });

  it("renders the loading state in the page's own shell", () => {
    render(<AgentSessionShellView backHref="/sessions" isLoading />);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(
      screen.getByRole("status", { name: SESSION_DETAIL_LOADING_LABEL })
    ).toBeVisible();
  });

  it.each([
    {
      isLoading: true,
      isError: true,
      errorKind: SessionDetailErrorKind.ProviderError,
    },
    {
      isLoading: false,
      isError: true,
      errorKind: SessionDetailErrorKind.ProviderError,
    },
    {
      isLoading: false,
      isError: true,
      errorKind: SessionDetailErrorKind.NotPresent,
    },
    { isLoading: false, isError: false },
    { isLoading: false, session: populatedAgentSessionDetailFixture },
  ])("retains one mount analytics registration on every path %#", (props) => {
    readRenderedEvent.mockClear();
    render(
      <AppCoreStoryProviders>
        <AgentSessionShellView {...props} backHref="/sessions" />
      </AppCoreStoryProviders>
    );
    expect(readRenderedEvent).toHaveBeenCalledExactlyOnceWith(
      SharedAnalyticsComponent.AgentSessionDetailView
    );
  });

  it("does not redirect an ordinary Details link with the default main file", () => {
    query.value = "tab=details";
    replace.mockClear();
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
        transcriptFileKey="main"
      />
    );
    expect(replace).not.toHaveBeenCalled();
    query.value = "";
  });

  it("honors an explicit tab on a cold load and drops the stale file", () => {
    query.value = "tab=details&view=trace&file=subagent%3Achild";
    replace.mockClear();
    render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
        transcriptFileKey="subagent:child"
      />
    );
    expect(replace).toHaveBeenCalledWith(
      "/sessions/test?tab=details&view=trace",
      {
        scroll: false,
      }
    );
    query.value = "";
  });

  it("still clears the tab when a file is addressed after mount", () => {
    query.value = "tab=details&view=trace";
    replace.mockClear();
    const view = render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    expect(replace).not.toHaveBeenCalled();

    query.value = "tab=details&view=trace&file=subagent%3Achild";
    view.rerender(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
        transcriptFileKey="subagent:child"
      />
    );

    expect(replace).toHaveBeenCalledWith(
      "/sessions/test?file=subagent%3Achild",
      { scroll: false }
    );
    query.value = "";
  });

  it("resets the retained Artifact when the session identity changes", () => {
    const view = render(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    const draft = screen.getByRole("textbox");
    const pane = (): SessionCommentsPaneProps =>
      readPaneProps.mock.lastCall?.[0];
    const host = () => readDetailProps.mock.lastCall?.[0].traceCommentsHost;
    const anchor: TraceTextAnchor = {
      endOffset: 2,
      row: 3,
      selectedText: "ok",
      sourceText: "ok",
      startOffset: 0,
      traceId: "first-trace",
      turnId: "first-turn",
    };
    act(() => pane().onRevealedAnchorChange(anchor));
    act(() => host().onTraceSelectionChange(anchor));
    expect(host().highlightAnchor).toBe(anchor);
    const firstJump = pane().traceJump;
    fireEvent.change(draft, { target: { value: "Previous session draft" } });
    view.rerender(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={{ ...populatedAgentSessionDetailFixture, id: "next-session" }}
      />
    );
    expect(screen.getByRole("textbox")).not.toBe(draft);
    expect(screen.getByRole("textbox")).toHaveValue("next-session");
    expect(pane().traceSelection).toBeNull();
    expect(host().highlightAnchor).toBeNull();
    expect(pane().traceJump).not.toBe(firstJump);
  });
});

function commentHrefBuilder(): (address: ArtifactCommentAddress) => string {
  const props = readActivityProps.mock.calls.at(0)?.at(0);
  if (!isRecord(props) || typeof props.buildCommentHref !== "function") {
    throw new Error("The Activity panel never received a link builder");
  }
  return props.buildCommentHref as (address: ArtifactCommentAddress) => string;
}
