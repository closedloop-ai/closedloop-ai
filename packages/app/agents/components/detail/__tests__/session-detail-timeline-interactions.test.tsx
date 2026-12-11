import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSessionDetailFixture,
  createTurnItemsSpanning,
  populatedAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { withProviders } from "./agent-session-detail-view.test-helpers";
import {
  getSessionTimelineTrackerLeft,
  makeActivityBucket,
  setElementRect,
} from "./session-detail-timeline-test-helpers";

const SUBAGENT_REVIEW_LANE_BUTTON_NAME = /review lane/i;
const DUPLICATE_TOOLS_BUTTON_NAME = /Ran 2 tools/i;
const ACTIVITY_SPAN = {
  endMs: Date.parse("2026-06-10T12:04:00.000Z"),
  startMs: Date.parse("2026-06-10T12:01:00.000Z"),
};
const JUMP_TO_ACTIVITY_BUCKET_NAME = /jump to activity bucket/i;
const JUMP_TO_FAILURES_NAME = /jump to failures & limits/i;
const _PR_1634_OPEN_LINK_NAME = /1634\s*open/i;
const _FEA_3628_LINK_NAME = /FEA-3628/;
const _PRD_538_LINK_NAME = /PRD-538/;
const PERCENT_STYLE_VALUE_REGEX = /%$/;
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Session detail timeline interaction contracts", () => {
  it("FEA-4186: scales an active session's timeline axis to last activity, not now or updatedAt", () => {
    const startedAt = "2026-06-10T12:00:00.000Z";
    const lastActivityAt = "2026-06-10T13:00:00.000Z";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T22:00:00.000Z"));
    try {
      renderDetail(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            startedAt: new Date(startedAt),
            lastActivityAt: new Date(lastActivityAt),
            updatedAt: new Date("2026-06-10T21:00:00.000Z"),
            endedAt: null,
            status: SESSION_STATUS.ACTIVE,
            turnItems: createTurnItemsSpanning(startedAt, lastActivityAt),
          })}
        />
      );

      const axisScale = document.querySelector<HTMLElement>(
        ".sd3-act-axis span[title]"
      );
      expect(axisScale).toHaveTextContent("1h 0m");
      expect(axisScale).not.toHaveTextContent("10h");
      expect(axisScale).not.toHaveTextContent("9h");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the session timeline tracker on the first clicked bucket when a stale scroll frame is pending", async () => {
    const user = userEvent.setup();
    let staleFrame: FrameRequestCallback | null = null;
    const requestFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        staleFrame = callback;
        return 42;
      });
    const cancelFrame = vi
      .spyOn(globalThis, "cancelAnimationFrame")
      .mockImplementation((id) => {
        if (id === 42) {
          staleFrame = null;
        }
      });

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the shared session detail scroller");
    }
    setElementRect(scroller, { height: 400, left: 0, top: 0, width: 800 });
    for (const row of document.querySelectorAll<HTMLElement>(
      ".st [data-row]"
    )) {
      setElementRect(row, {
        height: 24,
        left: 0,
        top: row.dataset.row === "0" ? 0 : 1000,
        width: 800,
      });
    }

    fireEvent.scroll(scroller);
    expect(requestFrame).toHaveBeenCalled();

    const jumpableBars = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    await user.click(jumpableBars.at(-1) as HTMLElement);

    const clickedLeft = getSessionTimelineTrackerLeft();
    expect(clickedLeft).toMatch(PERCENT_STYLE_VALUE_REGEX);
    expect(cancelFrame).toHaveBeenCalledWith(42);

    const requestFrameCallsAfterClick = requestFrame.mock.calls.length;
    fireEvent.scroll(scroller);
    expect(requestFrame).toHaveBeenCalledTimes(requestFrameCallsAfterClick);

    if (staleFrame) {
      act(() => staleFrame?.(0));
    }

    expect(getSessionTimelineTrackerLeft()).toBe(clickedLeft);
  });

  it("keeps recalculating active rows after a click whose programmatic scroll is clamped", async () => {
    const user = userEvent.setup();
    const requestFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation(() => 42);
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {});

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
    if (!scroller) {
      throw new Error("Expected the shared session detail scroller");
    }
    setElementRect(scroller, { height: 400, left: 0, top: 0, width: 800 });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => 0,
      set: () => {},
    });
    for (const row of document.querySelectorAll<HTMLElement>(
      ".st [data-row]"
    )) {
      setElementRect(row, {
        height: 24,
        left: 0,
        top: row.dataset.row === "0" ? 0 : 1000,
        width: 800,
      });
    }

    await user.click(
      screen.getAllByRole("button", {
        name: JUMP_TO_ACTIVITY_BUCKET_NAME,
      })[2]
    );

    requestFrame.mockClear();
    fireEvent.scroll(scroller);
    expect(requestFrame).toHaveBeenCalledTimes(1);
  });

  it("re-keys persisted activity buckets so a bar click jumps to the transcript row in its time slice (FEA-3412)", async () => {
    const user = userEvent.setup();
    const session = createAgentSessionDetailFixture({
      endedAt: new Date("2026-06-10T12:06:00.000Z"),
      activityBuckets: withProducerBinBounds(
        [
          makeActivityBucket({ label: "0m", tl0: 40 }),
          makeActivityBucket({ label: "1m", tl0: 41 }),
          makeActivityBucket({ label: "2m", tl0: 42 }),
        ],
        ACTIVITY_SPAN
      ),
    });

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    );

    const bars = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    expect(bars).toHaveLength(1);

    await user.click(bars[0]);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "0"
    );
  });

  it("still re-keys persisted buckets for a zero-duration session so bar clicks work (FEA-3412)", async () => {
    const user = userEvent.setup();
    const instantIso = "2026-06-10T12:01:00.000Z";
    const instant = new Date(instantIso);
    const session = createAgentSessionDetailFixture({
      startedAt: instant,
      updatedAt: instant,
      lastActivityAt: instant,
      endedAt: instant,
      turnItems: createTurnItemsSpanning(instantIso, instantIso),
      activityBuckets: withProducerBinBounds(
        [
          makeActivityBucket({ label: "0m", tl0: 40 }),
          makeActivityBucket({ label: "2m", tl0: 41 }),
          makeActivityBucket({ label: "4m", tl0: 42 }),
        ],
        { endMs: instant.getTime(), startMs: instant.getTime() }
      ),
    });

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    );

    const bars = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    expect(bars).toHaveLength(1);

    await user.click(bars[0]);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "0"
    );
  });

  it("buckets transcript rows over the real activity window when ended_at overshoots, so bars past the first slice anchor correctly (FEA-3586)", async () => {
    const user = userEvent.setup();
    const session = createAgentSessionDetailFixture({
      endedAt: new Date("2026-06-10T12:44:00.000Z"),
      activityBuckets: withProducerBinBounds(
        [
          makeActivityBucket({ label: "0m", tl0: 40 }),
          makeActivityBucket({ label: "1m", tl0: 41 }),
          makeActivityBucket({ label: "2m", tl0: 42 }),
        ],
        ACTIVITY_SPAN
      ),
    });

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    );

    const bars = screen.getAllByRole("button", {
      name: JUMP_TO_ACTIVITY_BUCKET_NAME,
    });
    expect(bars).toHaveLength(1);

    await user.click(bars[0]);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "0"
    );
  });

  it("keeps the trace gutter separate without active row background fill", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    const firstMessageRow = document.querySelector<HTMLElement>(".st-msg");
    const firstCost = document.querySelector(".st-gut-line.cost");

    expect(firstMessageRow).toBeInTheDocument();
    expect(firstMessageRow?.className).not.toContain("bg-primary");
    expect(firstCost).toHaveTextContent("$1.29");
  });

  it("supports timeline jumps, tools, and subagent expansion", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    expect(
      screen.getByText("Please inspect the shared session detail screen.")
    ).toBeInTheDocument();
    expect(screen.getByText("Ran 2 tools")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.getAllByText("rg").length).toBeGreaterThan(0);
    expect(screen.getAllByText("vitest").length).toBeGreaterThan(0);
    expect(
      screen.queryByText("Verify import ownership and state coverage.")
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: SUBAGENT_REVIEW_LANE_BUTTON_NAME })
    );
    expect(
      screen.getByText("Verify import ownership and state coverage.")
    ).toBeInTheDocument();

    await user.click(
      screen.getAllByRole("button", {
        name: JUMP_TO_ACTIVITY_BUCKET_NAME,
      })[2]
    );
    await user.click(
      screen.getAllByRole("button", {
        name: JUMP_TO_FAILURES_NAME,
      })[0]
    );
  });

  it("keeps repeated tool calls keyed uniquely when expanded", async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const sessionWithDuplicateTools = createAgentSessionDetailFixture({
      turnItems: populatedAgentSessionDetailFixture.turnItems?.map((item) =>
        item.type === "tools"
          ? {
              ...item,
              defaultOpen: false,
              failN: 0,
              hasFail: false,
              items: [
                { detail: "", err: false, label: "exec_command" },
                { detail: "", err: false, label: "exec_command" },
              ],
              summary: "Ran 2 tools",
            }
          : item
      ),
    });

    try {
      renderDetail(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={sessionWithDuplicateTools}
        />
      );

      await user.click(
        screen.getByRole("button", { name: DUPLICATE_TOOLS_BUTTON_NAME })
      );

      expect(screen.getAllByText("exec_command")).toHaveLength(2);
      expect(
        consoleErrorSpy.mock.calls.filter(([message]) =>
          String(message).includes("same key")
        )
      ).toHaveLength(0);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

function renderDetail(ui: React.ReactElement) {
  return render(withProviders(ui));
}
