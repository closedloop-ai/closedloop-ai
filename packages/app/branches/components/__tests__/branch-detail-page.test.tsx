import {
  type BranchDataState,
  BranchDataState as BranchDataStateValue,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { BranchDetailTabParam } from "@repo/api/src/types/notification-routes";
import { ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import { BRANCH_SESSIONS_EMPTY_TITLE } from "@repo/app/shared/components/sessions-timeline/timeline-panel-states";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchDetailErrorKind } from "../../lib/branch-detail-error";
import { BranchShellView } from "../branch-shell-view";
import { baseProps, makeSession } from "./branch-detail-page.fixtures";
import {
  fakeBranchesSource,
  makeDetail,
  renderBranchShell,
  resetBranchShellTestState,
  traceFixtureByBranch,
} from "./branch-shell-integration-test-helpers";

const BACK_TO_BRANCHES_RE = /back to branches/i;
const SESSIONS_TIMELINE_TAB_RE = /^sessions$/i;
const LEAD_TIME_FOR_CHANGE_RE = /^lead time for change$/i;
const COST_BREAKDOWN_TITLE = "Cost breakdown";
const NO_SESSIONS_TITLE = BRANCH_SESSIONS_EMPTY_TITLE;
const BRANCH_SYNC_TITLE = "Branch sync in progress";
const ISSUE_LINK_NAME = "Issue FEA-3595";
const TWO_SESSIONS_SUB_RE = /·\s*2 sessions/;
const ONE_SESSION_SUB_RE = /·\s*1 session\b/;
const COMBINED_SESSION_TRACE_RE = /^Combined session trace/;
const PR_TIMELINE_TITLE_RE = /^PR timeline/;

beforeEach(resetBranchShellTestState);

afterEach(() => {
  globalThis.localStorage.clear();
  globalThis.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("BranchShellView", () => {
  it("keeps the populated Branch details surface free of critical WCAG 2.2 AA violations", async () => {
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );

    await expectCriticalAxeClean(container);
  });

  it("shows a skeleton while the first detail read is pending", () => {
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ isLoading: true })} />
    );
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  });

  it("forwards getArtifactHref to the delivered panel so a recognized artifact links (FEA-4292)", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({ linkedArtifacts: [{ slug: "FEA-3595" }] }),
          getArtifactHref: (slug) => `/acme/issues/${slug}`,
        })}
      />
    );

    const link = screen.getByRole("link", { name: ISSUE_LINK_NAME });
    expect(link).toHaveAttribute("href", "/acme/issues/FEA-3595");
  });

  it("leaves the artifact inert when no getArtifactHref seam is injected (desktop parity, FEA-4292)", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({ linkedArtifacts: [{ slug: "FEA-3595" }] }),
        })}
      />
    );

    expect(screen.getByText("FEA-3595")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: ISSUE_LINK_NAME })
    ).not.toBeInTheDocument();
  });

  it("renders provider errors separately from not-present branches", () => {
    renderBranchShell(<BranchShellView {...baseProps({ isError: true })} />);
    expect(screen.getByText("Branch provider unavailable")).toBeInTheDocument();
    const back = screen.getByRole("link", { name: BACK_TO_BRANCHES_RE });
    expect(back).toHaveAttribute("href", "/branches");
  });

  it("renders the not-found state with a Back to Branches link for not-present errors", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          errorKind: BranchDetailErrorKind.NotPresent,
          isError: true,
        })}
      />
    );
    expect(screen.getByText("Branch not found")).toBeInTheDocument();
    const back = screen.getByRole("link", { name: BACK_TO_BRANCHES_RE });
    expect(back).toHaveAttribute("href", "/branches");
  });

  it("renders the no-sessions invite CTA when the branch has no sessions", async () => {
    traceFixtureByBranch.set("b-1", []);
    renderBranchShell(
      <BranchShellView
        {...baseProps({ detail: makeDetail({ sessions: [], sessionIds: [] }) })}
      />,
      { tab: ArtifactDetailTab.Sessions }
    );
    expect(await screen.findByText(NO_SESSIONS_TITLE)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Artifact" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Sessions" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  });

  it("renders an awaiting-sync state from typed detail dataState", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({
            dataState: BranchDataStateValue.AwaitingSync,
            sessions: [],
            sessionIds: [],
          }),
        })}
      />
    );

    expect(screen.getByText(BRANCH_SYNC_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("renders a not-present state from typed detail dataState", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({
            dataState: BranchDataStateValue.NotPresent,
            sessions: [],
            sessionIds: [],
          }),
        })}
      />
    );

    expect(screen.getByText("Branch no longer present")).toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("keeps no-sessions distinct for typed and compatibility detail payloads", async () => {
    traceFixtureByBranch.set("b-1", []);
    const { rerender } = renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({
            dataState: BranchDataStateValue.NoSessions,
            sessions: [],
            sessionIds: [],
          }),
        })}
      />,
      { tab: ArtifactDetailTab.Sessions }
    );

    expect(await screen.findByText(NO_SESSIONS_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(BRANCH_SYNC_TITLE)).not.toBeInTheDocument();

    rerender(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({
            sessions: [],
            sessionIds: [],
          }),
        })}
      />
    );

    expect(await screen.findByText(NO_SESSIONS_TITLE)).toBeInTheDocument();
  });

  it("falls back to ready rendering for unknown newer dataState values with sessions", () => {
    renderBranchShell(
      <BranchShellView
        {...baseProps({
          detail: makeDetail({
            dataState: "newer_state" as BranchDataState,
          }),
        })}
      />
    );

    expect(screen.getByText(COST_BREAKDOWN_TITLE)).toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_TITLE)).not.toBeInTheDocument();
  });

  it("renders all four canonical tabs with Artifact active by default", () => {
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );
    const branchTab = screen.getByRole("tab", { name: "Artifact" });
    const sessionsTab = screen.getByRole("tab", {
      name: SESSIONS_TIMELINE_TAB_RE,
    });
    expect(branchTab).toHaveAttribute("aria-selected", "true");
    expect(sessionsTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText(COST_BREAKDOWN_TITLE)).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Artifact",
      "Sessions",
      "Details",
      "Activity",
    ]);
    expect(screen.queryByText("Contributing sessions")).not.toBeInTheDocument();
  });

  it("uses the canonical framed Branch canvas as the keyboard-accessible scroll owner", () => {
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );
    const canvas = screen.getByRole("region", { name: "Branch" });
    expect(canvas).toHaveAttribute("data-artifact-frame", "framed");
    expect(canvas).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
    expect(canvas.tabIndex).toBe(0);
    expect(canvas.closest('[role="tabpanel"]')).not.toHaveClass(
      "overflow-y-auto"
    );
    expect(canvas.parentElement?.parentElement).toHaveClass(
      ...ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS.split(" ")
    );
  });
  it("shows the selected-cycle waterfall heading once", () => {
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );
    expect(screen.getAllByText(LEAD_TIME_FOR_CHANGE_RE)).toHaveLength(1);
  });

  it("opens Sessions from the legacy mention deep-link alias (FEA-3490)", () => {
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />,
      {
        tab: BranchDetailTabParam.SessionsTimeline,
      }
    );

    expect(screen.getByRole("tab", { name: "Artifact" })).toHaveAttribute(
      "aria-selected",
      "false"
    );
    expect(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText(COST_BREAKDOWN_TITLE)).not.toBeInTheDocument();
  });

  it("switches to the Sessions & timeline tab", async () => {
    const user = userEvent.setup();
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );

    expect(await screen.findByText("done")).toBeInTheDocument();
    expect(screen.getByText(COST_BREAKDOWN_TITLE)).not.toBeVisible();
  });

  it("unmounts the Sessions trace on return to Branch details, then restores it from cache on re-open", async () => {
    const user = userEvent.setup();
    const traceSpy = vi.spyOn(fakeBranchesSource, "trace");
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    expect(await screen.findByText("done")).toBeInTheDocument();
    expect(traceSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("tab", { name: "Artifact" }));
    expect(screen.getByText(COST_BREAKDOWN_TITLE)).toBeInTheDocument();
    expect(screen.queryByText("done")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    expect(await screen.findByText("done")).toBeInTheDocument();
    expect(screen.getByText(COST_BREAKDOWN_TITLE)).not.toBeVisible();
    expect(traceSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps the timeline's scroll owner separate from the page-level comments pane", async () => {
    const user = userEvent.setup();
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />,
      { tab: ArtifactDetailTab.Sessions }
    );
    expect(await screen.findByText("done")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Show comments rail" })
    );
    const scroller = container.querySelector(".sd3-scroll");
    const rail = screen.getByRole("complementary", { name: "Comments" });
    const shell = container.querySelector(
      '[data-slot="artifact-detail-shell"]'
    );
    const panel = screen.getByRole("tabpanel", { name: "Sessions" });
    expect(scroller).toHaveClass("sd3-scroll");
    expect(panel.contains(scroller)).toBe(true);
    expect(panel).toHaveClass("min-h-0", "flex-1");
    expect(shell?.contains(rail)).toBe(true);
    expect(panel.contains(rail)).toBe(false);
    expect(scroller?.contains(rail)).toBe(false);
    expect(rail).toBeVisible();
  });
  it("supports production comments rail resize in the Sessions & timeline tab", async () => {
    const user = userEvent.setup();
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    expect(await screen.findByText("done")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Show comments rail" })
    );

    const shell = container.querySelector<HTMLElement>(".sd3");
    const rail = screen.getByRole("complementary", {
      name: "Comments",
    });
    const resizeHandle = screen.getByRole("separator", {
      name: "Resize comments rail",
    });

    if (!(shell && rail && resizeHandle)) {
      throw new Error("Expected the branch comments rail resize handle");
    }

    fireEvent.pointerDown(resizeHandle, { clientX: 700 });
    fireEvent.pointerMove(globalThis.window, { clientX: 600 });
    fireEvent.pointerUp(globalThis.window);

    await waitFor(() => expect(rail).toHaveStyle({ width: "440px" }));
  });

  it("supports keyboard resizing with bounded separator values", async () => {
    const user = userEvent.setup();
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );

    await user.click(
      screen.getByRole("button", { name: "Show comments rail" })
    );
    const resizeHandle = screen.getByRole("separator", {
      name: "Resize comments rail",
    });
    expect(resizeHandle).toHaveAttribute("aria-valuenow", "340");

    fireEvent.keyDown(resizeHandle, { key: "ArrowLeft" });
    expect(resizeHandle).toHaveAttribute("aria-valuenow", "356");
    fireEvent.keyDown(resizeHandle, { key: "Home" });
    expect(resizeHandle).toHaveAttribute("aria-valuenow", "280");
    fireEvent.keyDown(resizeHandle, { key: "End" });
    expect(resizeHandle).toHaveAttribute("aria-valuenow", "560");
  });

  it("pins the timeline marker to the end when the trace scroller reaches bottom", async () => {
    const user = userEvent.setup();
    const detail = makeDetail();
    traceFixtureByBranch.set(detail.id, [
      {
        type: "sessionstart",
        sessionId: "s1",
        t: "2026-06-17T10:00:00.000Z",
        actor: { name: "alice", harness: "claude" },
      },
      {
        type: "say",
        sessionId: "s1",
        t: "2026-06-17T10:30:00.000Z",
        tMs: 0,
        cumCostUsd: null,
        actorName: "alice",
        text: "Middle timestamp before session end",
      },
      { type: "end", sessionId: "s1", text: "Terminal trace row" },
    ]);
    const { container } = renderBranchShell(
      <BranchShellView {...baseProps({ detail })} />
    );

    await user.click(
      screen.getByRole("tab", { name: SESSIONS_TIMELINE_TAB_RE })
    );
    expect(
      await screen.findByText("Middle timestamp before session end")
    ).toBeInTheDocument();

    const timelineScroller =
      container.querySelector<HTMLElement>(".sd3-scroll");
    if (!timelineScroller) {
      throw new Error("Expected the Sessions & timeline scroller");
    }

    Object.defineProperty(timelineScroller, "clientHeight", {
      configurable: true,
      value: 100,
    });
    Object.defineProperty(timelineScroller, "scrollHeight", {
      configurable: true,
      value: 500,
    });
    timelineScroller.scrollTop = 400;
    fireEvent.scroll(timelineScroller);

    await waitFor(() => {
      expect(
        container.querySelector<HTMLElement>(".bq-bars-wrap .tl-here")?.style
          .left
      ).toBe("100%");
      expect(container.querySelector(".bq-bar:last-child")).toHaveClass("hot");
    });
  });

  it("agrees between the Combined session trace and the PR timeline on the distinct-session count for a merged PR (FEA-4269)", async () => {
    const sessionA = {
      ...makeSession(),
      sessionId: "s1",
      name: "Session one",
      startedAt: "2026-06-17T10:00:00.000Z",
      endedAt: "2026-06-17T11:00:00.000Z",
      ownerUserName: "Alice",
    };
    const sessionB = {
      ...makeSession(),
      sessionId: "s2",
      name: "Session two",
      startedAt: "2026-06-17T13:00:00.000Z",
      endedAt: "2026-06-17T14:00:00.000Z",
      ownerUserName: "Bob",
    };
    const detail = makeDetail({
      status: BranchStatus.Merged,
      prState: "MERGED",
      mergedAt: "2026-06-17T15:00:00.000Z",
      estimatedCostUsd: 4.5,
      sessionIds: ["s1", "s2"],
      sessions: [sessionA, sessionB],
    });
    traceFixtureByBranch.set(detail.id, [
      {
        type: "sessionstart",
        sessionId: "s1",
        t: "2026-06-17T10:00:00.000Z",
        actor: { name: "Alice", harness: "claude" },
      },
      {
        type: "say",
        sessionId: "s2",
        t: "2026-06-17T13:00:00.000Z",
        tMs: 0,
        cumCostUsd: null,
        actorName: "Bob",
        text: "second session trace row",
      },
    ]);

    renderBranchShell(<BranchShellView {...baseProps({ detail })} />, {
      tab: BranchDetailTabParam.SessionsTimeline,
    });

    expect(
      await screen.findByText("second session trace row")
    ).toBeInTheDocument();

    const prTimelineSub = findSectionSub(PR_TIMELINE_TITLE_RE);
    const combinedTraceSub = findSectionSub(COMBINED_SESSION_TRACE_RE);
    expect(prTimelineSub).toMatch(TWO_SESSIONS_SUB_RE);
    expect(combinedTraceSub).toMatch(TWO_SESSIONS_SUB_RE);
    expect(combinedTraceSub).toBe(prTimelineSub);
  });

  it("shows the SAME distinct count on both headers when one session is duplicated across two PR links (FEA-4269, davetho)", async () => {
    const duplicatedSession = {
      ...makeSession(),
      sessionId: "s1",
      name: "Session one",
      startedAt: "2026-06-17T10:00:00.000Z",
      endedAt: "2026-06-17T11:00:00.000Z",
      ownerUserName: "Alice",
    };
    const detail = makeDetail({
      status: BranchStatus.Merged,
      prState: "MERGED",
      mergedAt: "2026-06-17T15:00:00.000Z",
      estimatedCostUsd: 4.5,
      sessionIds: ["s1"],
      sessions: [duplicatedSession, { ...duplicatedSession }],
    });
    traceFixtureByBranch.set(detail.id, [
      {
        type: "sessionstart",
        sessionId: "s1",
        t: "2026-06-17T10:00:00.000Z",
        actor: { name: "Alice", harness: "claude" },
      },
      {
        type: "say",
        sessionId: "s1",
        t: "2026-06-17T10:30:00.000Z",
        tMs: 0,
        cumCostUsd: null,
        actorName: "Alice",
        text: "duplicated session trace row",
      },
    ]);

    renderBranchShell(<BranchShellView {...baseProps({ detail })} />, {
      tab: BranchDetailTabParam.SessionsTimeline,
    });

    expect(
      await screen.findByText("duplicated session trace row")
    ).toBeInTheDocument();

    const prTimelineSub = findSectionSub(PR_TIMELINE_TITLE_RE);
    const combinedTraceSub = findSectionSub(COMBINED_SESSION_TRACE_RE);
    expect(prTimelineSub).toMatch(ONE_SESSION_SUB_RE);
    expect(combinedTraceSub).toMatch(ONE_SESSION_SUB_RE);
    expect(combinedTraceSub).not.toMatch(TWO_SESSIONS_SUB_RE);
    expect(combinedTraceSub).toBe(prTimelineSub);
  });

  it("does not render the descoped conversation rail", () => {
    renderBranchShell(
      <BranchShellView {...baseProps({ detail: makeDetail() })} />
    );
    expect(screen.queryByText("Conversation")).not.toBeInTheDocument();
  });
});

function findSectionSub(titleRe: RegExp): string {
  const titles = Array.from(
    document.querySelectorAll<HTMLElement>(".bq-act-title")
  );
  const match = titles.find((el) => titleRe.test(el.textContent ?? ""));
  const sub = match?.querySelector<HTMLElement>(".bq-act-sub");
  if (!sub?.textContent) {
    throw new Error(`No .bq-act-sub for section title ${titleRe}`);
  }
  return sub.textContent;
}
