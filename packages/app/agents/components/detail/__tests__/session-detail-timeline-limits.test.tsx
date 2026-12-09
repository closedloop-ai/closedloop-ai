import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  findTooltipLabel,
  withProviders,
} from "./agent-session-detail-view.test-helpers";
import {
  createLimitDotSession,
  createNeutralLimitTargetTurnItems,
  createRateLimitProseTurnItems,
  createSameTimestampLimitTurnItems,
  createThrottleMentionFailureTurnItems,
  getOnlyRedTimelineDot,
  getOnlyTimelineDot,
} from "./session-detail-timeline-test-helpers";

const _PR_1634_OPEN_LINK_NAME = /1634\s*open/i;
const _FEA_3628_LINK_NAME = /FEA-3628/;
const _PRD_538_LINK_NAME = /PRD-538/;
const THROTTLED_FOR_FIVE_MINUTES_TEXT = /Throttled for 5m/;
const LIMIT_EVENT_TIME = "2026-06-10T12:10:00.000Z";
const LIMIT_EVENT_ROW = 7;
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Session detail limit markers and target rows", () => {
  it("renders fallback limit evidence as one red timeline dot when persisted markers exist", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession()}
      />
    );

    expect(document.querySelector(".sd3-dot.d-b")).toBeInTheDocument();
    expect(document.querySelector(".sd3-dot.d-g")).toBeInTheDocument();
    const redDot = getOnlyRedTimelineDot();

    await user.hover(redDot);
    expect(await findTooltipLabel("Failures & limits")).toBeInTheDocument();
    expect(screen.getByText("Usage Limit")).toBeInTheDocument();

    await user.click(redDot);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      String(LIMIT_EVENT_ROW)
    );
  });

  it("scrolls the transcript to a commit/PR dot's first event and flashes it", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession()}
      />
    );

    await user.click(getOnlyTimelineDot("g"));
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "8"
    );
  });

  it("flashes a human-steering dot's first event on click", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession()}
      />
    );

    await user.click(getOnlyTimelineDot("b"));
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      "0"
    );
  });

  it("does not jump to the top when a dot's first event has no trace row", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          markers: [
            {
              kind: "commit",
              label: "Checkpoint commit",
              t: "12:16:00",
              tl: undefined as unknown as number,
              x: 80,
            },
          ],
        })}
      />
    );

    await user.click(getOnlyTimelineDot("g"));
    expect(document.querySelector(".st-flash")).toBeNull();
  });

  it("does not crash when limit evidence exists without activity buckets", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          activityBuckets: [],
          events: [
            {
              agentExternalId: "agent-main",
              createdAt: LIMIT_EVENT_TIME,
              eventType: SessionTraceThrottleSourceType.UsageLimit,
              externalEventId: "bucketless-limit-event",
              summary: "Usage limit reached.",
            },
          ],
          markers: [],
          turnItems: [],
        })}
      />
    );

    expect(
      screen.getByText("No activity recorded for this session.")
    ).toBeInTheDocument();
  });

  it("renders throttle source fallback when throttles are empty", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          throttleSources: [
            {
              errorCode: null,
              limitKind: "session_limit",
              observedAt: LIMIT_EVENT_TIME,
              provider: "Codex",
              resetAt: "2026-06-10T12:15:00.000Z",
              retryAfterSeconds: 300,
              sourceType: SessionTraceThrottleSourceType.UsageLimit,
              statusCode: 429,
            },
          ],
        })}
      />
    );

    const redDot = getOnlyRedTimelineDot();
    await user.hover(redDot);
    expect(
      await screen.findByText("Session Limit (Codex, HTTP 429)")
    ).toBeInTheDocument();

    await user.click(redDot);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      String(LIMIT_EVENT_ROW)
    );
  });

  it("keeps explicit throttles authoritative and jumps them to the nearest trace row", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          throttles: [
            {
              durMin: 5,
              t0: LIMIT_EVENT_TIME,
              t1: "2026-06-10T12:15:00.000Z",
              tl: 0,
              x0: 50,
            },
          ],
        })}
      />
    );

    const redDot = getOnlyRedTimelineDot();
    await user.hover(redDot);
    expect(
      await screen.findByText(THROTTLED_FOR_FIVE_MINUTES_TEXT)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SessionTraceThrottleSourceType.UsageLimit)
    ).not.toBeInTheDocument();

    await user.click(redDot);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      String(LIMIT_EVENT_ROW)
    );
  });

  it("renders a turn-item limit event once when persisted markers are absent", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          markers: [],
        })}
      />
    );

    const redDot = getOnlyRedTimelineDot();
    await user.hover(redDot);
    expect(
      await screen.findByText(SessionTraceThrottleSourceType.UsageLimit)
    ).toBeInTheDocument();
    expect(screen.queryByText("2 events")).not.toBeInTheDocument();
  });

  it("does not render a limit dot for ordinary trace prose that mentions rate limits", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          turnItems: createRateLimitProseTurnItems(),
        })}
      />
    );

    expect(document.querySelectorAll(".sd3-drail .sd3-dot.d-r")).toHaveLength(
      0
    );
  });

  it("does not render a limit dot when 429 is part of another identifier", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [
            {
              agentExternalId: "agent-main",
              createdAt: LIMIT_EVENT_TIME,
              eventType: "comment",
              externalEventId: "unrelated-identifier-event",
              summary: "Reviewed PR #1429 before continuing.",
            },
          ],
          turnItems: createNeutralLimitTargetTurnItems(),
        })}
      />
    );

    expect(document.querySelectorAll(".sd3-drail .sd3-dot.d-r")).toHaveLength(
      0
    );
  });

  it("does not render a limit dot when only an event summary mentions a rate limit", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [
            {
              agentExternalId: "agent-main",
              createdAt: LIMIT_EVENT_TIME,
              eventType: "tool_result",
              externalEventId: "github-secondary-rate-limit-event",
              summary:
                "GitHub API returned a secondary rate limit; retried the call.",
            },
          ],
          turnItems: createNeutralLimitTargetTurnItems(),
        })}
      />
    );

    expect(document.querySelectorAll(".sd3-drail .sd3-dot.d-r")).toHaveLength(
      0
    );
  });

  it("does not render a limit dot for a failure turn item that discusses throttling", () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          turnItems: createThrottleMentionFailureTurnItems(),
        })}
      />
    );

    expect(document.querySelectorAll(".sd3-drail .sd3-dot.d-r")).toHaveLength(
      0
    );
  });

  it("renders a limit dot from a recorded throttle even when the transcript never mentions limits", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          throttles: [
            {
              durMin: 5,
              t0: LIMIT_EVENT_TIME,
              t1: "2026-06-10T12:15:00.000Z",
              tl: 0,
              x0: 50,
            },
          ],
          turnItems: createNeutralLimitTargetTurnItems(),
        })}
      />
    );

    const redDot = getOnlyRedTimelineDot();
    await user.hover(redDot);
    expect(
      await screen.findByText(THROTTLED_FOR_FIVE_MINUTES_TEXT)
    ).toBeInTheDocument();

    await user.click(redDot);
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      String(LIMIT_EVENT_ROW)
    );
  });

  it("resolves a structured limit turn item to its own row when timestamps collide", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [],
          turnItems: createSameTimestampLimitTurnItems(),
        })}
      />
    );

    await user.click(getOnlyRedTimelineDot());
    expect(document.querySelector(".st-flash")).toHaveAttribute(
      "data-row",
      String(LIMIT_EVENT_ROW)
    );
  });

  it("uses the matched limit signal when fallback event summaries are generic", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createLimitDotSession({
          events: [
            {
              agentExternalId: "agent-main",
              createdAt: LIMIT_EVENT_TIME,
              data: { statusCode: 429 },
              eventType: SessionTraceThrottleSourceType.ApiError,
              externalEventId: "generic-limit-event",
              summary: "Request failed.",
            },
          ],
          turnItems: createNeutralLimitTargetTurnItems(),
        })}
      />
    );

    const redDot = getOnlyRedTimelineDot();
    await user.hover(redDot);
    expect(await screen.findByText("HTTP 429")).toBeInTheDocument();
  });
});

function renderDetail(ui: React.ReactElement) {
  return render(withProviders(ui));
}
