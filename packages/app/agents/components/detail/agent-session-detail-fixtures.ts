import type {
  ActivityBucket,
  AgentSessionDetail,
  SessionMarker,
  TurnActor,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { AgentSessionOrigin } from "@repo/api/src/types/agent-session-origin";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";

const BASE_TIME = "2026-06-10T12:00:00.000Z";

export function createAgentSessionDetailFixture(
  overrides: Partial<AgentSessionDetail> = {}
): AgentSessionDetail {
  const agentActor = {
    name: "gpt-5.5",
    sessionId: "session-detail-1",
    human: null,
    color: "var(--primary)",
    harness: "codex",
  };
  const humanActor = {
    name: null,
    sessionId: "session-detail-1",
    human: "Ada Lovelace",
    color: "hsl(210 65% 45%)",
  };
  const session: AgentSessionDetail = {
    id: "session-detail-1",
    slug: "SES-1",
    externalSessionId: "ext-session-1",
    name: "Desktop implementation session",
    status: SESSION_STATUS.INACTIVE,
    origin: AgentSessionOrigin.DesktopSync,
    harness: "codex",
    cwd: "repos/closedloop-ai",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    repo: "closedloop-ai/closedloop-ai",
    worktreePath: "worktrees/closedloop-ai-fea-1707",
    model: "gpt-5.5",
    primaryModel: "gpt-5.5",
    models: ["gpt-5.5"],
    branch: "fea-1707",
    prs: [],
    prsMerged: 0,
    cost: "$4.82",
    wallClock: "20m",
    activeAgent: "18m",
    waitingUser: null,
    linesAdded: 120,
    linesRemoved: 12,
    mergedAuthoredPrLinesChanged: 120,
    filesChanged: 4,
    turns: 8,
    toolCallsTotal: 5,
    steeringEpisodes: 1,
    autonomy: 82,
    tokensIn: 12_000,
    tokensOut: 3200,
    cache: 900,
    cacheWrite: 400,
    userColor: "hsl(210 65% 45%)",
    activityBuckets: [],
    span: null,
    markers: [],
    throttles: [],
    phases: [],
    phaseIterations: {},
    phaseLoopbacks: [],
    startedAt: new Date(BASE_TIME),
    updatedAt: new Date("2026-06-10T12:18:00.000Z"),
    lastActivityAt: new Date("2026-06-10T12:18:00.000Z"),
    lastSyncedAt: new Date("2026-06-10T12:19:00.000Z"),
    endedAt: new Date("2026-06-10T12:20:00.000Z"),
    awaitingInputSince: null,
    inputTokens: 12_000,
    outputTokens: 3200,
    cacheReadTokens: 900,
    cacheWriteTokens: 400,
    estimatedCost: 4.82,
    agentCount: 3,
    toolUseCount: 5,
    errorCount: 1,
    baseBranch: "main",
    sourceArtifactId: "FEA-1707",
    sourceLoopId: "loop-1",
    user: {
      id: "user-1",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
      avatarUrl: null,
    },
    computeTarget: {
      id: "target-1",
      machineName: "Ada's MacBook",
      isOnline: true,
      lastSeenAt: new Date("2026-06-10T12:21:00.000Z"),
      lastAgentSessionSyncAt: new Date("2026-06-10T12:19:00.000Z"),
    },
    project: {
      id: "project-1",
      name: "Desktop MLP",
      slug: "PRO-1",
    },
    metadata: {
      branch: "fea-1707",
      validation: "rendered-screen",
      messages: [
        {
          role: "human",
          timestamp: "2026-06-10T12:01:00.000Z",
          text: "Please inspect the shared session detail screen.",
        },
        {
          role: "assistant",
          timestamp: "2026-06-10T12:01:20.000Z",
          model: "gpt-5.5",
          isThinking: true,
          text: "The dashboard mixes metrics and transcript; a dedicated trace view reads better.",
        },
        {
          role: "assistant",
          timestamp: "2026-06-10T12:01:30.000Z",
          model: "gpt-5.5",
          text: "I will replace the details dashboard with a Session Trace workspace.",
        },
      ],
    },
    tokenUsageByModel: [
      {
        model: "gpt-5.5",
        inputTokens: 12_000,
        outputTokens: 3200,
        cacheReadTokens: 900,
        cacheWriteTokens: 400,
        estimatedCostUsd: 4.82,
      },
    ],
    attribution: {
      repositoryFullName: "closedloop-ai/closedloop-ai",
      worktreePath: "worktrees/closedloop-ai-fea-1707",
      sourceArtifactId: "FEA-1707",
      sourceLoopId: "loop-1",
      baseBranch: "main",
    },
    agents: [
      {
        externalAgentId: "agent-main",
        name: "Implementation worker",
        type: "main",
        status: "completed",
        currentTool: null,
        startedAt: BASE_TIME,
        updatedAt: "2026-06-10T12:18:00.000Z",
        endedAt: "2026-06-10T12:20:00.000Z",
        parentExternalAgentId: null,
      },
      {
        externalAgentId: "agent-review",
        name: "Review lane",
        type: "subagent",
        subagentType: "review",
        status: "failed",
        currentTool: null,
        startedAt: "2026-06-10T12:04:00.000Z",
        updatedAt: "2026-06-10T12:12:00.000Z",
        endedAt: "2026-06-10T12:12:00.000Z",
        parentExternalAgentId: "agent-main",
      },
      {
        externalAgentId: "agent-ui",
        name: "Rendered UI checker",
        type: "subagent",
        subagentType: "visual",
        status: "completed",
        currentTool: "playwright",
        startedAt: "2026-06-10T12:08:00.000Z",
        updatedAt: "2026-06-10T12:17:00.000Z",
        endedAt: "2026-06-10T12:17:00.000Z",
        parentExternalAgentId: "agent-main",
      },
    ],
    events: [
      {
        externalEventId: "event-1",
        agentExternalId: "agent-main",
        eventType: "session_started",
        summary: "Implementation started.",
        createdAt: BASE_TIME,
      },
      {
        externalEventId: "event-2",
        agentExternalId: "agent-main",
        eventType: "tool_use",
        toolName: "rg",
        summary: "Inspected current detail callers.",
        data: { pattern: "AgentSessionDetailView" },
        createdAt: "2026-06-10T12:02:00.000Z",
      },
      {
        externalEventId: "event-3",
        agentExternalId: "agent-review",
        eventType: "error",
        toolName: "vitest",
        summary: "Review lane found an import ownership issue.",
        data: { file: "packages/app/agents/components/detail/example.tsx" },
        createdAt: "2026-06-10T12:12:00.000Z",
      },
      {
        externalEventId: "event-4",
        agentExternalId: "agent-ui",
        eventType: "tool_use",
        toolName: "playwright",
        summary: "Captured desktop and mobile screenshots.",
        createdAt: "2026-06-10T12:17:00.000Z",
      },
    ],
    turnItems: [
      {
        type: "prompt",
        _row: 0,
        t: "2026-06-10T12:01:00.000Z",
        tMs: Date.parse("2026-06-10T12:01:00.000Z"),
        cum: 0,
        actor: humanActor,
        text: "Please inspect the shared session detail screen.",
      },
      {
        type: "say",
        _row: 1,
        t: "2026-06-10T12:01:20.000Z",
        tMs: Date.parse("2026-06-10T12:01:20.000Z"),
        cum: 0.003,
        costDelta: 0.003,
        actor: agentActor,
        isThinking: true,
        model: "gpt-5.5",
        text: "The dashboard mixes metrics and transcript; a dedicated trace view reads better.",
      },
      {
        type: "say",
        _row: 2,
        t: "2026-06-10T12:01:30.000Z",
        tMs: Date.parse("2026-06-10T12:01:30.000Z"),
        cum: 0.063,
        costDelta: 0.06,
        actor: agentActor,
        model: "gpt-5.5",
        text: "I will replace the details dashboard with a Session Trace workspace.",
      },
      {
        type: "tools",
        _row: 3,
        t: "2026-06-10T12:02:00.000Z",
        tMs: Date.parse("2026-06-10T12:02:00.000Z"),
        endMs: Date.parse("2026-06-10T12:03:00.000Z"),
        cum: 1.293,
        costDelta: 1.23,
        actor: agentActor,
        summary: "Ran 2 tools",
        items: [
          { label: "rg", detail: "AgentSessionDetailView", err: false },
          { label: "vitest", detail: "detail view coverage", err: true },
        ],
        hasFail: true,
        failN: 1,
        defaultOpen: true,
        cats: { tool: 2 },
      },
      {
        type: "event",
        _row: 4,
        t: "2026-06-10T12:03:30.000Z",
        tMs: Date.parse("2026-06-10T12:03:30.000Z"),
        dot: "g",
        text: "Initial implementation checkpoint after #3.",
        tag: "checkpoint",
      },
      {
        type: "subagent",
        _row: 5,
        t: "2026-06-10T12:04:00.000Z",
        tMs: Date.parse("2026-06-10T12:04:00.000Z"),
        cum: 2.403,
        costDelta: 1.11,
        actor: agentActor,
        sub: "Review lane",
        subagentType: "review",
        status: "failed",
        model: "gpt-5.5",
        duration: "8m",
        tokens: null,
        cost: null,
        body: [
          {
            kind: "task",
            text: "Verify import ownership and state coverage.",
          },
          {
            kind: "tool",
            text: "vitest",
            t: "2026-06-10T12:12:00.000Z",
            err: true,
          },
          {
            kind: "status",
            text: "failed",
            t: "2026-06-10T12:12:00.000Z",
            err: true,
          },
        ],
      },
      {
        type: "end",
        text: "Session completed.",
      },
    ],
    ...overrides,
  };

  return {
    ...session,
    agentCount: overrides.agents?.length ?? session.agents.length,
    toolUseCount:
      overrides.events?.filter((event) => event.toolName).length ??
      session.toolUseCount,
    errorCount:
      overrides.events?.filter((event) =>
        event.eventType.toLowerCase().includes("error")
      ).length ?? session.errorCount,
  };
}

export const populatedAgentSessionDetailFixture =
  createAgentSessionDetailFixture();

export const emptyAgentsAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Empty agent session",
    agents: [],
    events: [],
    turnItems: [],
  });

export const noErrorAgentSessionDetailFixture = createAgentSessionDetailFixture(
  {
    name: "No-error session",
    agents: populatedAgentSessionDetailFixture.agents.map((agent) => ({
      ...agent,
      status: "completed",
    })),
    events: populatedAgentSessionDetailFixture.events.filter(
      (event) => !event.eventType.toLowerCase().includes("error")
    ),
  }
);

export const errorChainAgentSessionDetailFixture =
  createAgentSessionDetailFixture();

export const nullDateAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Null date session",
    endedAt: null,
    agents: populatedAgentSessionDetailFixture.agents.map((agent) => ({
      ...agent,
      startedAt: agent.externalAgentId === "agent-review" ? "not-a-date" : null,
      endedAt: null,
    })),
  });

export const longContentAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "A very long shared agent session detail title that must wrap cleanly without overlapping adjacent controls",
    worktreePath:
      "worktrees/closedloop-ai-fea-1707/packages/app/agents/components/detail/with/a/very/long/path/that/should/not/clip",
    events: populatedAgentSessionDetailFixture.events.map((event) => ({
      ...event,
      summary:
        "This event summary is intentionally long to verify wrapping and scrolling behavior in the timeline and tooltip surfaces without clipped readable content.",
    })),
  });

export const truncatedEventsAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Truncated event stream session",
    eventsTruncated: true,
  });

export const truncatedTilingAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Truncated activity tiling session",
    activitySegmentRowsTruncated: true,
  });

export const truncatedEventsWithTranscriptAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Truncated event stream with archived transcript",
    eventsTruncated: true,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: "2026-08-04T13:35:00.000Z",
        permanentFailureReason: null,
      },
    ],
  });

export const UNRECOGNIZED_AGENT_SESSION_STATUS =
  "INACTIVE_FROM_A_NEWER_SERVER" as AgentSessionDetail["status"];

export const unknownStateAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Session in a status this build does not recognize",
    status: UNRECOGNIZED_AGENT_SESSION_STATUS,
  });

export function createTurnItemsSpanning(
  startedAt: Date | string,
  endedAt: Date | string
): TurnItem[] {
  const items = createAgentSessionDetailFixture().turnItems ?? [];
  const sourceMs = items.filter(isPlottedTurnItem).map((item) => item.tMs);
  const sourceStartMs = Math.min(...sourceMs);
  const sourceSpanMs = Math.max(...sourceMs) - sourceStartMs;
  const targetStartMs = new Date(startedAt).getTime();
  const targetSpanMs = new Date(endedAt).getTime() - targetStartMs;
  const mapMs = (ms: number): number => {
    if (sourceSpanMs === 0) {
      return targetStartMs;
    }
    return Math.round(
      targetStartMs + ((ms - sourceStartMs) / sourceSpanMs) * targetSpanMs
    );
  };
  return items.map((item) => retimeTurnItem(item, mapMs));
}

type PlottedTurnItem = Extract<TurnItem, { tMs: number }>;

function isPlottedTurnItem(item: TurnItem): item is PlottedTurnItem {
  return "tMs" in item;
}

function retimeTurnItem(
  item: TurnItem,
  mapMs: (ms: number) => number
): TurnItem {
  if (!isPlottedTurnItem(item)) {
    return item;
  }
  const tMs = mapMs(item.tMs);
  const t = new Date(tMs).toISOString();
  if (item.type === "tools") {
    return { ...item, endMs: mapMs(item.endMs), t, tMs };
  }
  return { ...item, t, tMs };
}

function buildMarkerWithoutJumpRow(): SessionMarker {
  const marker = {
    kind: "commit" as const,
    x: 60,
    t: "2026-06-10T13:00:00.000Z",
    label: "commit with no resolvable turn",
    tl: 0,
  };
  Reflect.deleteProperty(marker, "tl");
  return marker;
}

export const idleJumpTargetsAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Idle jump targets session",
    activityBuckets: [
      {
        key: "idle-story-0",
        label: "0m",
        cIn: 0.5,
        cOut: 0.3,
        cCache: 0.1,
        total: 4,
        toolStart: 2,
        tl0: 0,
        byModel: { "gpt-5.5": { cIn: 0.5, cOut: 0.3, cCache: 0.1 } },
      },
      {
        key: "idle-story-1",
        label: "45m",
        cIn: 0,
        cOut: 0,
        cCache: 0,
        total: 0,
        toolStart: 0,
        tl0: null,
        byModel: {},
      },
      {
        key: "idle-story-2",
        label: "90m",
        cIn: 0.4,
        cOut: 0.2,
        cCache: 0.1,
        total: 3,
        toolStart: 1,
        tl0: 1,
        byModel: { "gpt-5.5": { cIn: 0.4, cOut: 0.2, cCache: 0.1 } },
      },
    ],
    markers: [
      {
        kind: "prompt",
        x: 100,
        t: "2026-06-10T13:30:00.000Z",
        label: "steer past the first hour",
        tl: 1,
      },
      buildMarkerWithoutJumpRow(),
    ],
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
  });

export const columnHitTargetAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Column hit target session",
    activityBuckets: [
      {
        key: "hit-target-story-0",
        label: "12:00",
        cIn: 0.001,
        cOut: 0.001,
        cCache: 0,
        total: 2,
        toolStart: 1,
        tl0: 0,
        byModel: { "gpt-5.5": { cIn: 0.001, cOut: 0.001, cCache: 0 } },
      },
      {
        key: "hit-target-story-1",
        label: "12:30",
        cIn: 0.4,
        cOut: 0.3,
        cCache: 0.2,
        total: 9,
        toolStart: 4,
        tl0: null,
        byModel: { "gpt-5.5": { cIn: 0.4, cOut: 0.3, cCache: 0.2 } },
      },
    ],
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:00:00.000Z"),
    updatedAt: new Date("2026-06-10T13:00:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:00:00.000Z"),
  });

const TRACE_AGENT_ACTOR: TurnActor = {
  name: "claude-opus-4-8",
  sessionId: "session-detail-1",
  human: null,
  color: "var(--primary)",
  harness: "claude",
};

const TRACE_HUMAN_ACTOR: TurnActor = {
  name: null,
  sessionId: "session-detail-1",
  human: "Ada Lovelace",
  color: "hsl(210 65% 45%)",
};

function tracePromptItem(
  row: number,
  offsetSeconds: number,
  text: string
): SessionTraceItem {
  const tMs = Date.parse(BASE_TIME) + offsetSeconds * 1000;
  return {
    type: "prompt",
    _row: row,
    t: new Date(tMs).toISOString(),
    tMs,
    cum: 0,
    actor: TRACE_HUMAN_ACTOR,
    text,
  };
}

function traceSayItem(
  row: number,
  offsetSeconds: number,
  text: string,
  cost: { cum: number; costDelta?: number }
): SessionTraceItem {
  const tMs = Date.parse(BASE_TIME) + offsetSeconds * 1000;
  return {
    type: "say",
    _row: row,
    t: new Date(tMs).toISOString(),
    tMs,
    cum: cost.cum,
    ...(cost.costDelta === undefined ? {} : { costDelta: cost.costDelta }),
    actor: TRACE_AGENT_ACTOR,
    model: "claude-opus-4-8",
    text,
  };
}

export const populatedSessionTraceItems: SessionTraceItem[] =
  populatedAgentSessionDetailFixture.turnItems ?? [];

export const flaggedSessionTraceItems: SessionTraceItem[] = [
  tracePromptItem(0, 60, "Summarize what the reaper actually closed."),
  {
    ...traceSayItem(
      1,
      80,
      "Every one of the 24 reaped lanes hit the 600s watchdog, not host load.",
      { cum: 0.42, costDelta: 0.42 }
    ),
    flag: { reason: "Disputed: watchdog attribution" },
  },
];

export const traceCostReadoutItems: SessionTraceItem[] = [
  tracePromptItem(0, 0, "Walk the branch and price each step."),
  traceSayItem(1, 20, "Read the branch head and diffed it against main.", {
    cum: 1.2,
    costDelta: 0.0034,
  }),
  tracePromptItem(2, 40, "Now the smallest step you took."),
  traceSayItem(3, 60, "Re-read one cached file: a few tokens, no round trip.", {
    cum: 1.2,
    costDelta: 0.000_03,
  }),
  tracePromptItem(4, 80, "And the step the producer never priced."),
  traceSayItem(
    5,
    100,
    "Replayed the cached plan; this turn carries no delta.",
    {
      cum: 2.5,
    }
  ),
  tracePromptItem(6, 120, "Last one."),
  traceSayItem(7, 140, "Nothing billable happened in this turn.", {
    cum: 2.5,
    costDelta: 0,
  }),
];

export const traceToolCardItems: SessionTraceItem[] = [
  tracePromptItem(0, 0, "Typecheck the affected slice."),
  {
    type: "tools",
    _row: 1,
    t: new Date(Date.parse(BASE_TIME) + 20_000).toISOString(),
    tMs: Date.parse(BASE_TIME) + 20_000,
    endMs: Date.parse(BASE_TIME) + 74_000,
    cum: 0.31,
    costDelta: 0.31,
    actor: TRACE_AGENT_ACTOR,
    summary: "Ran 2 tools",
    items: [
      {
        label: "Bash",
        detail: "pnpm turbo typecheck",
        err: false,
        detailState: "available",
        input: "pnpm turbo typecheck --filter=...@repo/design-system",
        output: "Tasks:    44 successful, 44 total\nCached:   41 cached",
        durationMs: 54_000,
        status: "exit 0",
      },
      {
        label: "Read",
        detail: "packages/app/agents/components/detail/session-trace.tsx",
        err: false,
        detailState: "unavailable",
      },
    ],
    hasFail: false,
    failN: 0,
    cats: { bash: 1, read: 1 },
  },
  {
    type: "tools",
    _row: 2,
    t: new Date(Date.parse(BASE_TIME) + 80_000).toISOString(),
    tMs: Date.parse(BASE_TIME) + 80_000,
    endMs: Date.parse(BASE_TIME) + 92_000,
    cum: 0.31,
    actor: TRACE_AGENT_ACTOR,
    summary: "Ran 6 tools",
    items: [],
    hasFail: false,
    failN: 0,
    cats: { tool: 6 },
  },
];

export const longTraceTextItems: SessionTraceItem[] = [
  tracePromptItem(
    0,
    0,
    "Here is the archive I was handed: https://closedloop-transcripts.s3.us-east-1.amazonaws.com/sessions/ext-session-1/main.jsonl?X-Amz-Signature=0f2c9a1b7d4e6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6a"
  ),
  traceSayItem(
    1,
    20,
    "Read the archive end to end. It is a single JSONL stream whose records interleave the human turns, the assistant turns, and every tool call the harness made, which means the parser cannot assume a record boundary lines up with a turn boundary and has to carry a partial line across every chunk it reads. That constraint is why the streaming reader exists at all, and it is also why a truncated final line has to parse rather than abort the whole render.",
    { cum: 0.88, costDelta: 0.88 }
  ),
];

export function createSessionTraceItemsOfLength(
  count: number
): SessionTraceItem[] {
  const items: SessionTraceItem[] = [];
  for (let row = 0; row < count; row += 1) {
    const offsetSeconds = row * 30;
    const turn = Math.floor(row / 2) + 1;
    items.push(
      row % 2 === 0
        ? tracePromptItem(row, offsetSeconds, `Step ${turn}: keep going.`)
        : traceSayItem(
            row,
            offsetSeconds,
            `Step ${turn} done, moved on to the next file.`,
            { cum: turn * 0.02, costDelta: 0.02 }
          )
    );
  }
  return items;
}

export function withProducerBinBounds(
  buckets: readonly ActivityBucket[],
  window: { endMs: number; startMs: number }
): ActivityBucket[] {
  const binMs =
    Math.max(1, window.endMs - window.startMs) / Math.max(1, buckets.length);
  return buckets.map((bucket, index) => ({
    ...bucket,
    binEndMs: window.startMs + (index + 1) * binMs,
    binStartMs: window.startMs + index * binMs,
  }));
}

export const metadataOnlyEvidenceAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Metrics without an archived transcript",
    evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.PermanentlyUnavailable,
        uploadedAt: null,
        permanentFailureReason: TranscriptSkipReason.TooLarge,
      },
    ],
  });

export const metadataOnlyTruncatedAgentSessionDetailFixture =
  createAgentSessionDetailFixture({
    name: "Truncated read without an archived transcript",
    evidenceCoverage: SessionEvidenceCoverage.MetadataOnly,
    eventsTruncated: true,
    transcripts: [
      {
        fileKey: "main",
        availability: TranscriptAvailability.PermanentlyUnavailable,
        uploadedAt: null,
        permanentFailureReason: TranscriptSkipReason.TooLarge,
      },
    ],
  });
