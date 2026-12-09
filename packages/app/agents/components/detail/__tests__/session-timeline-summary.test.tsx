import { SUBSCRIPTION_BILLING_MODES } from "@repo/api/src/types/billing-mode";
import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { resolveSessionDetailDurationWindow } from "@repo/app/agents/lib/session-detail-duration-window";
import { resolveSessionWallClockLabel } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  resetTraceComments,
  withProviders,
} from "./agent-session-detail-view.test-helpers";

const EM_DASH = "—";
const STALE_SPAN_STARTED_AT = new Date("2026-03-02T10:13:00Z");
const STALE_SPAN_NOW = new Date(
  STALE_SPAN_STARTED_AT.getTime() +
    (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 6) * 3_600_000
);
const TOKENS_TRIGGER_NAME = /tokens/i;
const COST_TRIGGER_NAME = /cost/i;
const SUBSCRIPTION_MODE = "pro";
const TOKENS_UNTRUSTWORTHY_MESSAGE =
  "Token usage for this session could not be read";
const TOKENS_EMPTY_MESSAGE = "No token usage recorded for this session";

afterEach(() => {
  resetTraceComments();
  vi.useRealTimers();
});

function renderDetail(
  overrides: Parameters<typeof createAgentSessionDetailFixture>[0]
) {
  const session = createAgentSessionDetailFixture(overrides);
  render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    )
  );
  return session;
}

function timelineHeader(): HTMLElement {
  const heading = screen.getByText("Session Timeline");
  const header = heading.closest(".sd3-act-head");
  if (!header) {
    throw new Error("Session Timeline header not found");
  }
  return header as HTMLElement;
}

describe("the timeline summary ships unconditionally", () => {
  it("states cost, tokens and duration with no feature flag enabled", () => {
    renderDetail({
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 12.5,
      inputTokens: 2_000_000,
      outputTokens: 100_000,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
    });

    const header = timelineHeader();
    expect(header).toHaveTextContent("$12.50");
    expect(header).toHaveTextContent("cost");
    expect(header).toHaveTextContent("2.10M");
    expect(header).toHaveTextContent("tokens");
    expect(header).toHaveTextContent("2h 17m");
  });
});

describe("the summary never states a number it cannot back", () => {
  it("dashes an uncomputable cost rather than printing $0.00", () => {
    renderDetail({
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 0,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
      turns: 0,
    });

    const header = timelineHeader();
    expect(
      within(header).getByRole("button", { name: COST_TRIGGER_NAME })
    ).toHaveTextContent(EM_DASH);
    expect(header).not.toHaveTextContent("$0.00");
  });

  it("dashes tokens when no token usage was recorded", () => {
    renderDetail({
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 0,
      inputTokens: 0,
      outputTokens: 0,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
      turns: 0,
    });

    const header = timelineHeader();
    expect(
      within(header).getByRole("button", { name: TOKENS_TRIGGER_NAME })
    ).toHaveTextContent(EM_DASH);
    const tokensTrigger = within(header).getByRole("button", {
      name: TOKENS_TRIGGER_NAME,
    });
    expect(tokensTrigger).toBeInTheDocument();
    tokensTrigger.focus();
    expect(tokensTrigger).toHaveFocus();
  });

  it("says a corrupt counter could not be READ, not that nothing was recorded", async () => {
    renderDetail({
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 0,
      inputTokens: -1,
      outputTokens: 0,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
      turns: 3,
    });

    const header = timelineHeader();
    expect(
      within(header).getByRole("button", { name: TOKENS_TRIGGER_NAME })
    ).toHaveTextContent(EM_DASH);
    expect(header).not.toHaveTextContent("-1");
    expect(header).not.toHaveTextContent("NaN");

    const tokensTrigger = within(header).getByRole("button", {
      name: TOKENS_TRIGGER_NAME,
    });
    tokensTrigger.focus();
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(TOKENS_UNTRUSTWORTHY_MESSAGE);
    expect(tooltip).not.toHaveTextContent(TOKENS_EMPTY_MESSAGE);
  });

  it("prints a genuinely-zero-cost run's real token count, not a dash", () => {
    renderDetail({
      billingMode: SUBSCRIPTION_MODE,
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 0,
      inputTokens: 1_500_000,
      outputTokens: 0,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
      turns: 12,
    });

    expect(SUBSCRIPTION_BILLING_MODES.has(SUBSCRIPTION_MODE)).toBe(true);
    const header = timelineHeader();
    expect(header).toHaveTextContent("1.50M");
    expect(header).toHaveTextContent("$0.00");
    expect(
      within(header).getByRole("button", { name: COST_TRIGGER_NAME })
    ).not.toHaveTextContent(EM_DASH);
    expect(
      within(header).getByRole("button", { name: COST_TRIGGER_NAME })
    ).toBeInTheDocument();
  });
});

describe("the summary agrees with the rest of the page", () => {
  it("prints the run's duration, from the canonical Duration chain", () => {
    const session = renderDetail({
      endedAt: new Date("2026-03-02T12:30:00Z"),
      estimatedCost: 4.82,
      inputTokens: 12_000,
      startedAt: new Date("2026-03-02T10:13:00Z"),
      status: SESSION_STATUS.INACTIVE,
    });

    const expected = resolveSessionWallClockLabel(
      session.startedAt ?? null,
      resolveSessionDetailDurationWindow(session),
      Date.now()
    );
    expect(expected).toBe("2h 17m");
    expect(timelineHeader()).toHaveTextContent(expected as string);
  });

  it("ISS-10364: keeps reporting a span for a long-silent stored-active run", () => {
    vi.useFakeTimers();
    vi.setSystemTime(STALE_SPAN_NOW);
    renderDetail({
      endedAt: null,
      estimatedCost: 4.82,
      inputTokens: 12_000,
      lastActivityAt: STALE_SPAN_STARTED_AT,
      startedAt: STALE_SPAN_STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    });

    const expected = resolveSessionWallClockLabel(
      STALE_SPAN_STARTED_AT,
      resolveSessionDetailDurationWindow({
        endedAt: null,
        status: SESSION_STATUS.ACTIVE,
      }),
      STALE_SPAN_NOW.getTime()
    );
    expect(timelineHeader()).toHaveTextContent(expected as string);
  });
});
