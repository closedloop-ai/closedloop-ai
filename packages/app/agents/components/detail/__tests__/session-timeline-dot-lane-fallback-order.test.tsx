import type {
  AgentSessionDetail,
  SessionThrottle,
  SyncedAgentSessionEvent,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import { TraceScrollOutcome } from "@repo/app/agents/lib/trace-scroll-target";
import { getDotJumpRow } from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import { resolveSessionTimelineWindow } from "@repo/app/shared/lib/session-trace/timeline-window-bounds";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  buildActivityMarkers,
  buildLimitDotEvents,
} from "../session-activity-markers";
import { buildDotCells } from "../session-timeline-dot-cells";
import { SessionTimelineDotRail } from "../session-timeline-dot-rail";
import { createDotRailStageBuckets } from "../session-trace-scenario-fixture";
import { makeTimelineBucket } from "./session-timeline-scroll-harness";

const SESSION_START_MS = Date.parse("2026-06-10T09:00:00.000Z");
const MINUTE_MS = 60_000;
const BUCKET_COUNT = 1;
const FAIL_SUMMARY = "Ran 3 tools";

const AGENT_ACTOR = {
  name: "gpt-5.5",
  sessionId: "dot-lane-session",
  human: null,
  color: "var(--primary)",
  harness: "codex",
};
const HUMAN_ACTOR = {
  name: null,
  sessionId: "dot-lane-session",
  human: "Ada Lovelace",
  color: "var(--chart-2)",
};

const FAILURE_FIRST_TURNS: TurnItem[] = [
  promptTurn(0, 0, "Typecheck the affected slice."),
  promptTurn(1, 0.5, "Start with the desktop package."),
  failingToolTurn(2, 1),
  promptTurn(3, 30, "Now retry the failing command."),
  promptTurn(4, 100, "Summarise what broke."),
];
const FAILURE_FIRST_LIMIT_AT_MINUTE = 30;
const FAILURE_FIRST_LIMIT_ROW = 3;
const FAILURE_FIRST_FAIL_ROW = 2;

const LIMIT_FIRST_TURNS: TurnItem[] = [
  promptTurn(0, 0, "Typecheck the affected slice."),
  promptTurn(1, 50, "Keep going once the limit clears."),
  failingToolTurn(2, 60),
  promptTurn(3, 61, "Retry the failing command."),
  promptTurn(4, 62, "Check the second package."),
  promptTurn(5, 100, "Summarise what broke."),
];
const LIMIT_FIRST_LIMIT_AT_MINUTE = 50;
const LIMIT_FIRST_LIMIT_ROW = 1;
const LIMIT_FIRST_FAIL_ROW = 2;

const POISON_BUCKET_COUNT = 2;
const POISON_TURNS: TurnItem[] = [
  promptTurn(0, 0, "Typecheck the affected slice."),
  failingToolTurn(1, 2),
  promptTurn(2, 20, "Retry once the limit clears."),
  promptTurn(3, 50, "Check the second package."),
  promptTurn(4, 100, "Summarise what broke."),
];
const POISON_LIMIT_AT_MINUTE = 20;
const POISON_OUT_OF_WINDOW_MINUTE = 500;
const POISON_FAIL_ROW = 1;
const POISON_LIMIT_ROW = 2;
const OUT_OF_WINDOW_ROW = 4;

describe("trouble lane order on the ordinal fallback path (ISS-8721)", () => {
  it("targets the earlier FAILURE even though the later limit plots first", () => {
    const lane = troubleLane(
      fallbackSession(FAILURE_FIRST_TURNS, FAILURE_FIRST_LIMIT_AT_MINUTE)
    );

    expect(lane).toMatchObject([
      { kind: "fail", label: FAIL_SUMMARY, tl: FAILURE_FIRST_FAIL_ROW },
      { kind: "limit", tl: FAILURE_FIRST_LIMIT_ROW },
    ]);
    expect(getDotJumpRow(lane)).toBe(FAILURE_FIRST_FAIL_ROW);
  });

  it("targets the earlier LIMIT even though the later failure plots first", () => {
    const lane = troubleLane(
      fallbackSession(LIMIT_FIRST_TURNS, LIMIT_FIRST_LIMIT_AT_MINUTE)
    );

    expect(lane).toMatchObject([
      { kind: "limit", tl: LIMIT_FIRST_LIMIT_ROW },
      { kind: "fail", label: FAIL_SUMMARY, tl: LIMIT_FIRST_FAIL_ROW },
    ]);
    expect(getDotJumpRow(lane)).toBe(LIMIT_FIRST_LIMIT_ROW);
  });

  it.each([
    {
      expectedRow: FAILURE_FIRST_FAIL_ROW,
      first: "failure",
      limitAtMinute: FAILURE_FIRST_LIMIT_AT_MINUTE,
      turns: FAILURE_FIRST_TURNS,
    },
    {
      expectedRow: LIMIT_FIRST_LIMIT_ROW,
      first: "limit",
      limitAtMinute: LIMIT_FIRST_LIMIT_AT_MINUTE,
      turns: LIMIT_FIRST_TURNS,
    },
  ])(
    "clicking the trouble dot jumps to the bucket's earliest event ($first first)",
    async ({ expectedRow, limitAtMinute, turns }) => {
      const onJump = vi.fn();
      const session = fallbackSession(turns, limitAtMinute);
      const window = resolveSessionTimelineWindow(session);
      render(
        <SessionTimelineDotRail
          buckets={createDotRailStageBuckets(BUCKET_COUNT)}
          cells={buildDotCells(
            buildActivityMarkers(session, window),
            buildLimitDotEvents(session, window),
            BUCKET_COUNT
          )}
          disabled={false}
          hoverDot={null}
          onHoverDot={vi.fn()}
          onJump={onJump}
        />
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Jump to Failures & limits" })
      );

      expect(onJump).toHaveBeenCalledWith(
        expectedRow,
        true,
        TraceScrollOutcome.Unresolvable
      );
    }
  );

  it("carries the ordering instant on a dot from every limit source", () => {
    const window = resolveSessionTimelineWindow(
      fallbackSession(LIMIT_FIRST_TURNS, LIMIT_FIRST_LIMIT_AT_MINUTE)
    );

    const throttleDots = buildLimitDotEvents(
      fallbackSession(LIMIT_FIRST_TURNS, LIMIT_FIRST_LIMIT_AT_MINUTE),
      window
    );
    const derivedDots = buildLimitDotEvents(
      derivedLimitSourcesSession(LIMIT_FIRST_TURNS),
      window
    );

    expect(throttleDots).toHaveLength(1);
    expect(throttleDots[0].atMs).toBe(
      SESSION_START_MS + LIMIT_FIRST_LIMIT_AT_MINUTE * MINUTE_MS
    );
    expect(derivedDots).toHaveLength(3);
    expect(derivedDots.map((dot) => dot.atMs)).toEqual([
      SESSION_START_MS + 10 * MINUTE_MS,
      SESSION_START_MS + 20 * MINUTE_MS,
      SESSION_START_MS + 30 * MINUTE_MS,
    ]);
  });

  it("keeps a bucket's instant order when a LATER bucket holds an instantless dot", () => {
    const session = poisonedSession();
    const window = resolveSessionTimelineWindow(session);
    const cells = buildDotCells(
      buildActivityMarkers(session, window),
      buildLimitDotEvents(session, window),
      POISON_BUCKET_COUNT
    );

    expect(cells[1].r).toMatchObject([
      { kind: "limit", tl: OUT_OF_WINDOW_ROW },
    ]);
    expect(cells[0].r).toMatchObject([
      { kind: "fail", label: FAIL_SUMMARY, tl: POISON_FAIL_ROW },
      { kind: "limit", tl: POISON_LIMIT_ROW },
    ]);
    expect(getDotJumpRow(cells[0].r)).toBe(POISON_FAIL_ROW);
  });

  it("drops a MIXED lane to plotted position rather than comparing scales", () => {
    const session = createAgentSessionDetailFixture({
      events: [],
      markers: [],
      throttles: [
        throttleAt(FAILURE_FIRST_LIMIT_AT_MINUTE),
        throttleAt(POISON_OUT_OF_WINDOW_MINUTE),
      ],
      turnItems: FAILURE_FIRST_TURNS,
    });
    const window = resolveSessionTimelineWindow(session);

    const lane = buildDotCells(
      buildActivityMarkers(session, window),
      buildLimitDotEvents(session, window),
      BUCKET_COUNT
    )[0].r;

    expect(lane).toMatchObject([
      { kind: "limit", tl: FAILURE_FIRST_LIMIT_ROW },
      { kind: "fail", label: FAIL_SUMMARY, tl: FAILURE_FIRST_FAIL_ROW },
      { kind: "limit", tl: OUT_OF_WINDOW_ROW },
    ]);
    expect(getDotJumpRow(lane)).toBe(FAILURE_FIRST_LIMIT_ROW);
  });

  it("withholds the instant for a limit dated outside the window", () => {
    const session = fallbackSession(LIMIT_FIRST_TURNS, 400);
    const dots = buildLimitDotEvents(
      session,
      resolveSessionTimelineWindow(session)
    );

    expect(dots).toHaveLength(1);
    expect(dots[0].atMs).toBeUndefined();
    expect(dots[0].x).toBe(100);
  });
});

function troubleLane(session: AgentSessionDetail) {
  const window = resolveSessionTimelineWindow(session);
  return buildDotCells(
    buildActivityMarkers(session, window),
    buildLimitDotEvents(session, window),
    BUCKET_COUNT
  )[0].r;
}

function fallbackSession(
  turnItems: TurnItem[],
  limitAtMinute: number
): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    events: [],
    markers: [],
    throttles: [throttleAt(limitAtMinute)],
    turnItems,
  });
}

function mountedFallbackSession(
  turnItems: TurnItem[],
  limitAtMinute: number
): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: [makeTimelineBucket({ label: "0m", tl0: 0 })],
    events: [],
    markers: [],
    throttles: [throttleAt(limitAtMinute)],
    turnItems,
  });
}

function poisonedSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    events: [],
    markers: [],
    throttles: [
      throttleAt(POISON_LIMIT_AT_MINUTE),
      throttleAt(POISON_OUT_OF_WINDOW_MINUTE),
    ],
    turnItems: POISON_TURNS,
  });
}

function throttleAt(atMinute: number): SessionThrottle {
  const throttleMs = SESSION_START_MS + atMinute * MINUTE_MS;
  return {
    durMin: 5,
    t0: new Date(throttleMs).toISOString(),
    t1: new Date(throttleMs + 5 * MINUTE_MS).toISOString(),
    tl: 0,
    x0: 0,
  };
}

function derivedLimitSourcesSession(turnItems: TurnItem[]): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    events: [limitEvent(20)],
    markers: [],
    throttles: [],
    throttleSources: [
      {
        limitKind: "usage_limit",
        observedAt: new Date(SESSION_START_MS + 10 * MINUTE_MS).toISOString(),
        provider: "anthropic",
        sourceType: SessionTraceThrottleSourceType.UsageLimit,
      },
    ],
    turnItems: [...turnItems, limitTurn(9, 30)],
  });
}

function promptTurn(row: number, atMinute: number, text: string): TurnItem {
  const tMs = SESSION_START_MS + atMinute * MINUTE_MS;
  return {
    type: "prompt",
    _row: row,
    t: new Date(tMs).toISOString(),
    tMs,
    cum: 0,
    actor: HUMAN_ACTOR,
    text,
  };
}

function failingToolTurn(row: number, atMinute: number): TurnItem {
  const tMs = SESSION_START_MS + atMinute * MINUTE_MS;
  return {
    type: "tools",
    _row: row,
    t: new Date(tMs).toISOString(),
    tMs,
    endMs: tMs + 12_000,
    cum: 0.42,
    costDelta: 0.42,
    actor: AGENT_ACTOR,
    summary: FAIL_SUMMARY,
    items: [],
    hasFail: true,
    failN: 1,
    cats: { bash: 1 },
  };
}

function limitTurn(row: number, atMinute: number): TurnItem {
  const tMs = SESSION_START_MS + atMinute * MINUTE_MS;
  return {
    type: "event",
    _row: row,
    t: new Date(tMs).toISOString(),
    tMs,
    dot: "r",
    tag: "rate_limit",
    text: "Rate limit reached",
  };
}

function limitEvent(atMinute: number): SyncedAgentSessionEvent {
  return {
    createdAt: new Date(SESSION_START_MS + atMinute * MINUTE_MS).toISOString(),
    eventType: "usage_limit",
    externalEventId: "event-limit-1",
  };
}

const FAILURE_FIRST_MOUNTED_ANCHOR = 2;
const FAILURE_FIRST_MOUNTED_WRONG_ANCHOR = 3;
const LIMIT_FIRST_MOUNTED_ANCHOR = 0;
const LIMIT_FIRST_MOUNTED_WRONG_ANCHOR = 2;

describe("trouble-dot click target in the mounted detail view (ISS-8721)", () => {
  it.each([
    {
      expectedRow: FAILURE_FIRST_MOUNTED_ANCHOR,
      first: "failure",
      limitAtMinute: FAILURE_FIRST_LIMIT_AT_MINUTE,
      turns: FAILURE_FIRST_TURNS,
      wrongRow: FAILURE_FIRST_MOUNTED_WRONG_ANCHOR,
    },
    {
      expectedRow: LIMIT_FIRST_MOUNTED_ANCHOR,
      first: "limit",
      limitAtMinute: LIMIT_FIRST_LIMIT_AT_MINUTE,
      turns: LIMIT_FIRST_TURNS,
      wrongRow: LIMIT_FIRST_MOUNTED_WRONG_ANCHOR,
    },
  ])(
    "selects the bucket's earliest event's row, not the one that plots first ($first first)",
    async ({ expectedRow, limitAtMinute, turns, wrongRow }) => {
      const user = userEvent.setup();
      render(
        <AppCoreStoryProviders>
          <AgentSessionShellView
            backHref="/sessions"
            isLoading={false}
            session={mountedFallbackSession(turns, limitAtMinute)}
          />
        </AppCoreStoryProviders>
      );

      await user.click(
        await screen.findByRole("button", { name: "Jump to Failures & limits" })
      );

      const flashed = document.querySelector(".st-flash");
      expect(flashed).toHaveAttribute("data-row", String(expectedRow));
      expect(expectedRow).not.toBe(wrongRow);
    }
  );
});
