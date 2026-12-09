// gardener-support: test and story data, not shipped
import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";

const SCENARIO_START_ISO = "2026-06-10T09:00:00.000Z";
const SCENARIO_START_MS = Date.parse(SCENARIO_START_ISO);
const SCENARIO_SPAN_MS = 300_000;

const SCENARIO_AGENT_ACTOR = {
  name: "gpt-5.5",
  sessionId: "trace-scenario-session",
  human: null,
  color: "var(--primary)",
  harness: "codex",
};

const SCENARIO_HUMAN_ACTOR = {
  name: null,
  sessionId: "trace-scenario-session",
  human: "Ada Lovelace",
  color: "var(--chart-2)",
};

export type SessionTraceScenarioOverrides = {
  limitOffsetMs?: number;
  failOffsetMs?: number;
  limitRow?: number;
  failRow?: number;
  failSummary?: string;
  limitLabel?: string;
  withIdleSpan?: boolean;
  trailingIdleGapMs?: number;
};

export type SessionTraceScenario = {
  startMs: number;
  traceItems: SessionTraceItem[];
  markers: ActivityMarker[];
  limitDotEvents: ActivityMarker[];
  idleGapMs: number;
};

export function createSessionTraceScenario(
  overrides: SessionTraceScenarioOverrides = {}
): SessionTraceScenario {
  const {
    failOffsetMs = 240_000,
    failRow = 2,
    failSummary = "Ran 3 tools",
    limitLabel = "Rate limit reached",
    limitOffsetMs = 60_000,
    limitRow = 1,
    trailingIdleGapMs,
    withIdleSpan = true,
  } = overrides;

  const limitMs = SCENARIO_START_MS + limitOffsetMs;
  const failMs = SCENARIO_START_MS + failOffsetMs;
  const idleGapMs = Math.abs(failOffsetMs - limitOffsetMs);

  const limitItem: SessionTraceItem = {
    type: "event",
    _row: limitRow,
    t: new Date(limitMs).toISOString(),
    tMs: limitMs,
    dot: "r",
    text: limitLabel,
  };
  const failItem: SessionTraceItem = {
    type: "tools",
    _row: failRow,
    t: new Date(failMs).toISOString(),
    tMs: failMs,
    endMs: failMs + 12_000,
    cum: 0.42,
    costDelta: 0.42,
    actor: SCENARIO_AGENT_ACTOR,
    summary: failSummary,
    items: [
      {
        label: "Bash",
        detail: "pnpm turbo typecheck",
        err: true,
        detailState: "available",
        input: "pnpm turbo typecheck --filter=...@repo/app",
        output: "1 package failed",
        durationMs: 12_000,
        status: "exit 1",
      },
    ],
    hasFail: true,
    failN: 1,
    cats: { bash: 1 },
  };

  const trouble =
    limitOffsetMs <= failOffsetMs
      ? [limitItem, failItem]
      : [failItem, limitItem];

  return {
    startMs: SCENARIO_START_MS,
    idleGapMs,
    traceItems: [
      {
        type: "prompt",
        _row: 0,
        t: SCENARIO_START_ISO,
        tMs: SCENARIO_START_MS,
        cum: 0,
        actor: SCENARIO_HUMAN_ACTOR,
        text: "Typecheck the affected slice and report what broke.",
      },
      trouble[0],
      ...(withIdleSpan
        ? [{ type: "idle", gap: idleGapMs } as SessionTraceItem]
        : []),
      trouble[1],
      ...(trailingIdleGapMs === undefined
        ? []
        : [{ type: "idle", gap: trailingIdleGapMs } as SessionTraceItem]),
      { type: "end", text: "Session ended" },
    ],
    markers: [
      {
        kind: "fail",
        label: failSummary,
        t: new Date(failMs).toISOString(),
        tl: failRow,
        x: toScenarioPercent(failOffsetMs),
      },
    ],
    limitDotEvents: [
      {
        kind: "limit",
        label: limitLabel,
        t: new Date(limitMs).toISOString(),
        tl: limitRow,
        x: toScenarioPercent(limitOffsetMs),
      },
    ],
  };
}

function toScenarioPercent(offsetMs: number): number {
  return (offsetMs / SCENARIO_SPAN_MS) * 100;
}

export function createDotRailStageBuckets(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) => ({
    label: `${index * 5}m`,
    byModel: {},
    cCache: 0,
    cIn: 0,
    cOut: 0,
    key: `bucket-${index}`,
    tl0: index,
    toolStart: 0,
    total: 0,
  }));
}
