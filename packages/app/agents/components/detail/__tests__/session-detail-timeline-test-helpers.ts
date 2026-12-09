import {
  type ActivityBucket,
  type AgentSessionDetail,
  SessionTraceThrottleSourceType,
} from "@repo/api/src/types/agent-session";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";

const LIMIT_EVENT_TIME = "2026-06-10T12:10:00.000Z";
const LIMIT_EVENT_ROW = 7;

export function makeActivityBucket(
  overrides: Partial<ActivityBucket> & Pick<ActivityBucket, "label" | "tl0">
): ActivityBucket {
  return {
    cIn: 0.5,
    cOut: 0.3,
    cCache: 0.1,
    total: 1,
    toolStart: 0,
    byModel: { "gpt-5.5": { cIn: 0.5, cOut: 0.3, cCache: 0.1 } },
    ...overrides,
  };
}

export function getOnlyGreenTimelineDot(): HTMLElement {
  return getOnlyTimelineDot("g");
}

export function getOnlyTimelineDot(color: "b" | "g" | "r"): HTMLElement {
  const dots = document.querySelectorAll<HTMLElement>(
    `.sd3-drail .sd3-dot.d-${color}`
  );
  if (dots.length !== 1) {
    throw new Error(
      `Expected one "${color}" timeline dot, found ${dots.length}`
    );
  }
  return dots[0]!;
}

export function getOnlyRedTimelineDot(): HTMLElement {
  return getOnlyTimelineDot("r");
}

export function createLimitDotSession(
  overrides: Partial<AgentSessionDetail> = {}
): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: [],
    endedAt: new Date("2026-06-10T12:20:00.000Z"),
    events: [
      {
        agentExternalId: "agent-main",
        createdAt: LIMIT_EVENT_TIME,
        eventType: SessionTraceThrottleSourceType.UsageLimit,
        externalEventId: "limit-event",
        summary: "Usage limit reached.",
      },
    ],
    markers: [
      {
        kind: "prompt",
        label: "Initial prompt",
        t: "12:01:00",
        tl: 0,
        x: 5,
      },
      {
        kind: "commit",
        label: "Checkpoint commit",
        t: "12:16:00",
        tl: 8,
        x: 80,
      },
    ],
    name: "Limit marker session",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    throttles: [],
    turnItems: createLimitTurnItems(),
    updatedAt: new Date("2026-06-10T12:20:00.000Z"),
    ...overrides,
  });
}

export function createLimitTurnItems(): NonNullable<
  AgentSessionDetail["turnItems"]
> {
  const { agentActor, humanActor } = createLimitActors();

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-06-10T12:01:00.000Z",
      tMs: Date.parse("2026-06-10T12:01:00.000Z"),
      text: "Start the session limit investigation.",
      type: "prompt",
    },
    {
      _row: 5,
      actor: agentActor,
      cum: 0.01,
      model: "gpt-5.5",
      t: "2026-06-10T12:08:00.000Z",
      tMs: Date.parse("2026-06-10T12:08:00.000Z"),
      text: "Checking provider behavior before the limit.",
      type: "say",
    },
    {
      _row: LIMIT_EVENT_ROW,
      dot: "r",
      t: LIMIT_EVENT_TIME,
      tMs: Date.parse(LIMIT_EVENT_TIME),
      tag: SessionTraceThrottleSourceType.UsageLimit,
      text: "Usage limit reached.",
      type: "event",
    },
    {
      _row: 8,
      actor: agentActor,
      cum: 0.02,
      model: "gpt-5.5",
      t: "2026-06-10T12:16:00.000Z",
      tMs: Date.parse("2026-06-10T12:16:00.000Z"),
      text: "The session resumed after the limit window.",
      type: "say",
    },
    {
      text: "Session completed.",
      type: "end",
    },
  ];
}

export function createRateLimitProseTurnItems(): NonNullable<
  AgentSessionDetail["turnItems"]
> {
  const { agentActor, humanActor } = createLimitActors();

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-06-10T12:01:00.000Z",
      tMs: Date.parse("2026-06-10T12:01:00.000Z"),
      text: "Start the ordinary prose regression.",
      type: "prompt",
    },
    {
      _row: 5,
      actor: agentActor,
      cum: 0.01,
      model: "gpt-5.5",
      t: "2026-06-10T12:08:00.000Z",
      tMs: Date.parse("2026-06-10T12:08:00.000Z"),
      text: "We should document how rate limit messaging works later.",
      type: "say",
    },
    {
      text: "Session completed.",
      type: "end",
    },
  ];
}

export function createSameTimestampLimitTurnItems(): NonNullable<
  AgentSessionDetail["turnItems"]
> {
  const { agentActor, humanActor } = createLimitActors();

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-06-10T12:01:00.000Z",
      tMs: Date.parse("2026-06-10T12:01:00.000Z"),
      text: "Start the same-timestamp row regression.",
      type: "prompt",
    },
    {
      _row: 6,
      actor: agentActor,
      cum: 0.01,
      model: "gpt-5.5",
      t: LIMIT_EVENT_TIME,
      tMs: Date.parse(LIMIT_EVENT_TIME),
      text: "Adjacent non-limit row with the same timestamp.",
      type: "say",
    },
    {
      _row: LIMIT_EVENT_ROW,
      dot: "r",
      t: LIMIT_EVENT_TIME,
      tMs: Date.parse(LIMIT_EVENT_TIME),
      tag: SessionTraceThrottleSourceType.UsageLimit,
      text: "Provider paused.",
      type: "event",
    },
    {
      text: "Session completed.",
      type: "end",
    },
  ];
}

export function createThrottleMentionFailureTurnItems(): NonNullable<
  AgentSessionDetail["turnItems"]
> {
  const { humanActor } = createLimitActors();

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-06-10T12:01:00.000Z",
      tMs: Date.parse("2026-06-10T12:01:00.000Z"),
      text: "Start the throttle-mention failure regression.",
      type: "prompt",
    },
    {
      _row: LIMIT_EVENT_ROW,
      dot: "r",
      t: LIMIT_EVENT_TIME,
      tMs: Date.parse(LIMIT_EVENT_TIME),
      tag: "tool_error",
      text: "The tool failed; the agent noted it might be throttled with a 429.",
      type: "event",
    },
    {
      text: "Session completed.",
      type: "end",
    },
  ];
}

export function createNeutralLimitTargetTurnItems(): NonNullable<
  AgentSessionDetail["turnItems"]
> {
  const { agentActor, humanActor } = createLimitActors();

  return [
    {
      _row: 0,
      actor: humanActor,
      cum: 0,
      t: "2026-06-10T12:01:00.000Z",
      tMs: Date.parse("2026-06-10T12:01:00.000Z"),
      text: "Start the generic event summary regression.",
      type: "prompt",
    },
    {
      _row: LIMIT_EVENT_ROW,
      actor: agentActor,
      cum: 0.01,
      model: "gpt-5.5",
      t: LIMIT_EVENT_TIME,
      tMs: Date.parse(LIMIT_EVENT_TIME),
      text: "The provider returned an error.",
      type: "say",
    },
    {
      text: "Session completed.",
      type: "end",
    },
  ];
}

function createLimitActors() {
  return {
    agentActor: {
      color: "var(--primary)",
      harness: "codex",
      human: null,
      name: "gpt-5.5",
      sessionId: "limit-session",
    },
    humanActor: {
      color: "hsl(210 65% 45%)",
      human: "Ada Lovelace",
      name: null,
      sessionId: "limit-session",
    },
  };
}

export function setElementRect(
  element: HTMLElement | null,
  rect: Pick<DOMRect, "left" | "width"> &
    Partial<Pick<DOMRect, "height" | "top">>
) {
  if (!element) {
    return;
  }
  const top = rect.top ?? 0;
  const height = rect.height ?? 0;
  element.getBoundingClientRect = () =>
    ({
      bottom: top + height,
      height,
      left: rect.left,
      right: rect.left + rect.width,
      top,
      width: rect.width,
      x: rect.left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

export function getSessionTimelineTrackerLeft(): string | null {
  return (
    document.querySelector<HTMLElement>(".sd3-bars2-wrap .tl-here")?.style
      .left ?? null
  );
}
