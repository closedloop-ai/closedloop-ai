import { DECLARED_EVIDENCE_LAYER } from "@repo/api/src/activity-evidence-layers";
import {
  type AgentSessionDetail,
  SessionTracePhaseSourceType,
  type SyncedActivitySegmentRow,
} from "@repo/api/src/types/agent-session";
import { AgentSessionOrigin } from "@repo/api/src/types/agent-session-origin";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.ts";
import { currentUser as baseCurrentUser } from "./mock-users";

export const SESSION_ID = "019ecbbf-691a-76ca-ba72-aa554ed9b151";
export const DENSE_MARKER_LABEL =
  "Human steering checkpoint with enough text to verify the timeline tooltip wraps readable content instead of clipping the event label.";
const BASE_TIME = "2026-06-10T12:00:00.000Z";
const STACK_COMMIT_LABEL = "Commit and PR checkpoint";
const STACK_FAILURE_LABEL = "Failure and limit checkpoint";
const SESSION_END_TIME = "2026-06-10T12:20:00.000Z";
const IMPLEMENT_END_TIME = "2026-06-10T12:15:00.000Z";
const VALIDATE_END_TIME = "2026-06-10T12:18:00.000Z";
export const SESSION_DURATION_CAPTION = "20m 0s";

export function sessionDetailFixture(): AgentSessionDetail {
  const agentActor = {
    color: "var(--primary)",
    harness: "codex",
    human: null,
    name: "gpt-5.5",
    sessionId: SESSION_ID,
  };
  const humanActor = {
    color: "hsl(210 65% 45%)",
    human: "Ada Lovelace",
    name: null,
    sessionId: SESSION_ID,
  };

  return {
    activeAgent: "18m",
    activityBuckets: [],
    activitySegments: [
      {
        cacheReadTokens: 700,
        cacheWriteTokens: 300,
        confidence: 0.82,
        costUsd: 3.2,
        durationMs: 900_000,
        inputTokens: 9000,
        key: "implement",
        label: "Implement",
        outputTokens: 2400,
        source: SessionTracePhaseSourceType.Explicit,
      },
      {
        cacheReadTokens: 200,
        cacheWriteTokens: 100,
        confidence: 0.61,
        costUsd: 1.62,
        durationMs: 180_000,
        inputTokens: 3000,
        key: "validate",
        label: "Validate",
        outputTokens: 800,
        source: SessionTracePhaseSourceType.LoopPerf,
      },
      {
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        confidence: null,
        costUsd: 0,
        durationMs: 120_000,
        inputTokens: 0,
        key: "idle",
        label: "Idle",
        outputTokens: 0,
        source: null,
      },
    ],
    activitySegmentRows: activitySegmentTiling(),
    agentCount: 3,
    agents: [
      {
        currentTool: null,
        endedAt: "2026-06-10T12:20:00.000Z",
        externalAgentId: "agent-main",
        name: "Implementation worker",
        parentExternalAgentId: null,
        startedAt: BASE_TIME,
        status: "completed",
        task: "Extract the shared detail foundation.",
        type: "main",
        updatedAt: "2026-06-10T12:18:00.000Z",
      },
      {
        currentTool: null,
        endedAt: "2026-06-10T12:12:00.000Z",
        externalAgentId: "agent-review",
        name: "Review lane",
        parentExternalAgentId: "agent-main",
        startedAt: "2026-06-10T12:04:00.000Z",
        status: "failed",
        subagentType: "review",
        task: "Verify import ownership and state coverage.",
        type: "subagent",
        updatedAt: "2026-06-10T12:12:00.000Z",
      },
    ],
    attribution: {
      baseBranch: "main",
      repositoryFullName: "closedloop-ai/closedloop-ai",
      sourceArtifactId: "FEA-1768",
      sourceLoopId: "loop-session-detail-e2e",
      worktreePath: "worktrees/closedloop-ai-fea-1768-1769-1770",
    },
    autonomy: 82,
    awaitingInputSince: null,
    baseBranch: "main",
    branch: "fea-1768-1769-1770",
    cache: 900,
    cacheReadTokens: 900,
    cacheWrite: 400,
    cacheWriteTokens: 400,
    computeTarget: {
      id: "target-session-detail-e2e",
      isOnline: true,
      lastSeenAt: new Date("2026-06-10T12:21:00.000Z"),
      machineName: "Ada's MacBook",
    },
    cost: "$4.82",
    cwd: "repos/closedloop-ai",
    endedAt: new Date(SESSION_END_TIME),
    errorCount: 1,
    estimatedCost: 4.82,
    events: [
      {
        agentExternalId: "agent-main",
        createdAt: BASE_TIME,
        eventType: "session_started",
        externalEventId: "event-1",
        summary: "Implementation started.",
      },
      {
        agentExternalId: "agent-main",
        createdAt: "2026-06-10T12:02:00.000Z",
        data: { pattern: "AgentSessionDetailView" },
        eventType: "tool_use",
        externalEventId: "event-2",
        summary: "Inspected current detail callers.",
        toolName: "rg",
      },
      {
        agentExternalId: "agent-review",
        createdAt: "2026-06-10T12:12:00.000Z",
        data: {
          file: "packages/app/agents/components/detail/example.tsx",
        },
        eventType: "error",
        externalEventId: "event-3",
        summary: "Review lane found an import ownership issue.",
        toolName: "vitest",
      },
    ],
    externalSessionId: SESSION_ID,
    filesChanged: 4,
    harness: "codex",
    id: SESSION_ID,
    inputTokens: 12_000,
    lastActivityAt: new Date(SESSION_END_TIME),
    linesAdded: 120,
    linesRemoved: 12,
    markers: denseTimelineMarkers(),
    metadata: {
      branch: "fea-1768-1769-1770",
      validation: "rendered-screen",
      messages: [
        {
          role: "human",
          timestamp: "2026-06-10T12:01:00.000Z",
          text: "Please inspect the shared session detail screen.",
        },
        {
          role: "assistant",
          timestamp: "2026-06-10T12:01:30.000Z",
          text: "I will replace the details dashboard with a Session Trace workspace.",
        },
      ],
    },
    model: "gpt-5.5",
    models: ["gpt-5.5"],
    name: "Desktop implementation session",
    origin: AgentSessionOrigin.DesktopSync,
    outputTokens: 3200,
    phaseIterations: {},
    phaseLoopbacks: [],
    phases: [],
    primaryModel: "gpt-5.5",
    project: {
      id: "project-session-detail-e2e",
      name: "Desktop MLP",
      slug: "PRO-E2E",
    },
    prs: [],
    prsMerged: 0,
    repo: "closedloop-ai/closedloop-ai",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    slug: "SES-E2E",
    sourceArtifactId: "FEA-1768",
    sourceLoopId: "loop-session-detail-e2e",
    span: null,
    startedAt: new Date(BASE_TIME),
    status: SESSION_STATUS.INACTIVE,
    steeringEpisodes: 1,
    throttles: [
      {
        durMin: 5,
        t0: "2026-06-10T12:10:00.000Z",
        t1: "2026-06-10T12:15:00.000Z",
        tl: 0,
        x0: 75,
      },
    ],
    tokenUsageByModel: [
      {
        cacheReadTokens: 900,
        cacheWriteTokens: 400,
        estimatedCostUsd: 4.82,
        inputTokens: 12_000,
        model: "gpt-5.5",
        outputTokens: 3200,
      },
    ],
    tokensIn: 12_000,
    tokensOut: 3200,
    toolCallsTotal: 5,
    toolUseCount: 5,
    turnItems: [
      {
        _row: 0,
        actor: humanActor,
        cum: 0,
        t: "2026-06-10T12:01:00.000Z",
        tMs: Date.parse("2026-06-10T12:01:00.000Z"),
        text: "Please inspect the shared session detail screen.",
        type: "prompt",
      },
      {
        _row: 1,
        actor: agentActor,
        cum: 0.5,
        t: "2026-06-10T12:01:30.000Z",
        tMs: Date.parse("2026-06-10T12:01:30.000Z"),
        text: "I will replace the details dashboard with a Session Trace workspace.",
        type: "say",
      },
      {
        _row: 2,
        actor: agentActor,
        cats: { tool: 2 },
        cum: 1.14,
        defaultOpen: true,
        endMs: Date.parse("2026-06-10T12:03:00.000Z"),
        failN: 1,
        hasFail: true,
        items: [
          { detail: "AgentSessionDetailView", err: false, label: "rg" },
          { detail: "detail view coverage", err: true, label: "vitest" },
        ],
        summary: "Ran 2 tools",
        t: "2026-06-10T12:02:00.000Z",
        tMs: Date.parse("2026-06-10T12:02:00.000Z"),
        type: "tools",
      },
      {
        _row: 3,
        dot: "g",
        t: "2026-06-10T12:03:30.000Z",
        tMs: Date.parse("2026-06-10T12:03:30.000Z"),
        tag: "checkpoint",
        text: "Initial implementation checkpoint after #2.",
        type: "event",
      },
      {
        _row: 4,
        actor: agentActor,
        body: [
          {
            kind: "task",
            text: "Verify import ownership and state coverage.",
          },
          {
            err: true,
            kind: "tool",
            t: "2026-06-10T12:12:00.000Z",
            text: "vitest",
          },
          {
            err: true,
            kind: "status",
            t: "2026-06-10T12:12:00.000Z",
            text: "failed",
          },
        ],
        cost: null,
        cum: 2.25,
        duration: "8m",
        model: "gpt-5.5",
        status: "failed",
        sub: "Review lane",
        subagentType: "review",
        t: "2026-06-10T12:04:00.000Z",
        tMs: Date.parse("2026-06-10T12:04:00.000Z"),
        tokens: null,
        type: "subagent",
      },
      {
        text: "Session completed.",
        type: "end",
      },
    ],
    turns: 8,
    updatedAt: new Date("2026-06-10T12:18:00.000Z"),
    user: {
      avatarUrl: null,
      email: "ada@example.com",
      firstName: "Ada",
      id: "user-session-owner-e2e",
      lastName: "Lovelace",
    },
    userColor: "hsl(210 65% 45%)",
    waitingUser: null,
    wallClock: "20m",
    worktreePath: "worktrees/closedloop-ai-fea-1768-1769-1770",
  };
}

function activitySegmentTiling(): SyncedActivitySegmentRow[] {
  return [
    {
      phase: "implement",
      startMs: Date.parse(BASE_TIME),
      endMs: Date.parse(IMPLEMENT_END_TIME),
      confidence: 0.82,
      evidenceLayers: [DECLARED_EVIDENCE_LAYER],
      version: 1,
    },
    {
      phase: "validate",
      startMs: Date.parse(IMPLEMENT_END_TIME),
      endMs: Date.parse(VALIDATE_END_TIME),
      confidence: 0.61,
      evidenceLayers: ["structural"],
      version: 1,
    },
    {
      phase: "idle",
      startMs: Date.parse(VALIDATE_END_TIME),
      endMs: Date.parse(SESSION_END_TIME),
      confidence: 1,
      evidenceLayers: [],
      version: 1,
    },
  ];
}

function denseTimelineMarkers(): NonNullable<AgentSessionDetail["markers"]> {
  const markerX = 50;
  const markers: NonNullable<AgentSessionDetail["markers"]> = [
    {
      kind: "commit",
      label: STACK_COMMIT_LABEL,
      t: "12:01:30 PM",
      tl: 1,
      x: markerX,
    },
    {
      kind: "fail",
      label: STACK_FAILURE_LABEL,
      t: "12:01:45 PM",
      tl: 2,
      x: markerX,
    },
  ];
  for (let index = 0; index < 6; index += 1) {
    markers.push({
      kind: "prompt",
      label: index === 0 ? DENSE_MARKER_LABEL : `Dense steering event ${index}`,
      t: `12:0${index + 1}:00 PM`,
      tl: index,
      x: markerX,
    });
  }
  return markers;
}

export function currentUser() {
  return baseCurrentUser({
    clerkId: "clerk-session-detail-e2e-user",
    email: "session-detail-e2e@example.com",
    firstName: "Session",
    id: "user-session-detail-e2e",
    organizationId: "org-session-detail-e2e",
  });
}
