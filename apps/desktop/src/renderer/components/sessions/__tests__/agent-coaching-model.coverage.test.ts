import { describe, expect, it } from "vitest";
import type {
  AnalyticsData,
  EventWithSession,
  WorkflowQueryData,
} from "../../../../shared/agent-db-contract";
import {
  buildAgentCoachingTips,
  extractShellCommand,
} from "../agent-coaching-model";
import type { AgentCoachingInput } from "../agent-coaching-types";

function makeAnalytics(overrides: Partial<AnalyticsData> = {}): AnalyticsData {
  return {
    agentsByStatus: [],
    agentsByType: [],
    dailyEvents: [],
    eventsByType: [],
    sessionsByStatus: [],
    tokens: {
      byDay: [],
      byModel: [],
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      totalInputTokens: 120_000,
      totalOutputTokens: 30_000,
      windowDays: 30,
    },
    toolUsage: [{ count: 5, toolName: "Bash" }],
    totalAgents: 20,
    totalEvents: 1000,
    totalSessions: 10,
    ...overrides,
  } as AnalyticsData;
}

function makeWorkflow(
  overrides: Partial<WorkflowQueryData> = {}
): WorkflowQueryData {
  return {
    effectiveness: [],
    orchestration: {
      compactions: { sessions: 0, total: 0 },
      mainCount: 10,
      outcomes: [],
      sessionCount: 10,
      subagentTypes: [
        {
          completed: 8,
          count: 10,
          errors: 0,
          subagentType: "general-purpose",
        },
      ],
    },
    stats: {
      avgCompactions: 0,
      avgDepth: 1,
      avgDurationSec: 100,
      avgSubagents: 1,
      successRate: 0.9,
      totalAgents: 20,
      totalCompactions: 0,
      totalSessions: 10,
      totalSubagents: 12,
    },
    ...overrides,
  } as WorkflowQueryData;
}

function makeEvent(
  overrides: Partial<EventWithSession> = {}
): EventWithSession {
  return {
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "tool_use",
    id: "event-0",
    sessionId: "session-1",
    sessionName: "Session",
    summary: "read a file",
    toolName: "Bash",
    ...overrides,
  } as EventWithSession;
}

function makeInput(
  overrides: Partial<AgentCoachingInput> = {}
): AgentCoachingInput {
  return {
    analytics: makeAnalytics(),
    feedback: [],
    generatedAt: new Date("2026-06-18T12:00:00.000Z"),
    recentEvents: [makeEvent()],
    skills: [],
    workflow: makeWorkflow(),
    ...overrides,
  };
}

describe("buildTokenEfficiencyCandidate shell-tool fallback (no repeated-command candidate)", () => {
  it("falls back to the topShellTool's name and count when no reusable-command candidate exists", () => {
    const recentEvents: EventWithSession[] = [
      makeEvent({ id: "event-0", summary: "ls -la", toolName: "Bash" }),
      makeEvent({ id: "event-1", summary: "pwd", toolName: "Bash" }),
    ];
    const tips = buildAgentCoachingTips(
      makeInput({
        analytics: makeAnalytics({
          toolUsage: [{ count: 9, toolName: "Bash" }],
        }),
        recentEvents,
      })
    );

    const tokenTip = tips.find(
      (tip) => tip.id === "shell-probe-reusable-skill"
    );

    expect(tokenTip).toBeDefined();
    expect(tokenTip?.body).toContain("Move Bash to a reusable skill");
    expect(tokenTip?.detail.candidateFromThisDryRun?.observedCalls).toBe(9);
  });
});

describe("classifyCommand family classification via findReusableCommandCandidate", () => {
  function tokenTipFor(commands: string[]) {
    const recentEvents: EventWithSession[] = commands.map((summary, index) =>
      makeEvent({ id: `event-${index}`, summary, toolName: "Bash" })
    );
    const tips = buildAgentCoachingTips(
      makeInput({
        analytics: makeAnalytics({
          toolUsage: [{ count: 9, toolName: "Bash" }],
        }),
        recentEvents,
      })
    );
    return tips.find((tip) => tip.id === "shell-probe-reusable-skill");
  }

  it("classifies a repeated pnpm invocation as 'pnpm <subcommand>'", () => {
    const tip = tokenTipFor(["pnpm test", "pnpm test", "pnpm test"]);
    expect(tip?.body).toContain("Move pnpm test to a reusable skill");
  });

  it("classifies a repeated node invocation as 'node script'", () => {
    const tip = tokenTipFor([
      "node script.js",
      "node script.js",
      "node script.js",
    ]);
    expect(tip?.body).toContain("Move node script to a reusable skill");
  });

  it("classifies a repeated rtk-prefixed git invocation via the rtk-offset branch", () => {
    const tip = tokenTipFor([
      "rtk git commit -m wip",
      "rtk git commit -m wip",
      "rtk git commit -m wip",
    ]);
    expect(tip?.body).toContain("Move git commit to a reusable skill");
  });

  it("classifies an unrecognized single-token command as the bare token", () => {
    const tip = tokenTipFor(["whoami", "whoami", "whoami"]);
    expect(tip?.body).toContain("Move whoami to a reusable skill");
  });
});

describe("extractShellCommand JSON-data parsing branches (parseCommandFromEventData)", () => {
  it("extracts the command from a bare {command} JSON object", () => {
    const event = makeEvent({
      data: '{"command":"git status"}',
      summary: null,
    });
    expect(extractShellCommand(event)).toBe("git status");
  });
});
