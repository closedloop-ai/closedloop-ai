import { describe, expect, it } from "vitest";
import type {
  AnalyticsData,
  EventWithSession,
  WorkflowQueryData,
} from "../../../../shared/agent-db-contract";
import {
  buildAgentCoachingTips,
  filterGeneratedTipsByAdoptionSignal,
} from "../agent-coaching-model";
import { leverForCategory } from "../agent-coaching-scoring";
import type {
  AgentCoachingInput,
  AgentCoachingTip,
  AgentCoachingTipCategory,
} from "../agent-coaching-types";

const GENERATED_AT = new Date("2026-06-18T12:00:00.000Z");

describe("FEA-4179 generated-tip adoption gate", () => {
  it("drops a generated tip whose lever the user's metrics do not warrant", () => {
    const input = makeInput({
      analytics: null,
      recentEvents: [],
      skills: [],
      workflow: null,
    });

    const generated: AgentCoachingTip[] = [
      makeTip("wall-time-tip", "wall_time"),
    ];
    const kept = filterGeneratedTipsByAdoptionSignal(generated, input);

    expect(kept).toHaveLength(0);
  });

  it("keeps a generated tip whose lever the user's metrics DO warrant", () => {
    const input = makeInput({
      workflow: makeWorkflow({ avgDurationSec: 1800 }),
    });

    const generated: AgentCoachingTip[] = [
      makeTip("wall-time-tip", "wall_time"),
    ];
    const kept = filterGeneratedTipsByAdoptionSignal(generated, input);

    expect(kept.map((tip) => tip.id)).toEqual(["wall-time-tip"]);
  });

  it("gates multiple levers independently in one batch", () => {
    const input = makeInput({
      analytics: makeAnalytics({ inputTokens: 80_000, outputTokens: 20_000 }),
      recentEvents: [],
      workflow: makeWorkflow({ avgDurationSec: 60 }),
    });

    const generated: AgentCoachingTip[] = [
      makeTip("cost-tip", "cost"),
      makeTip("wall-time-tip", "wall_time"),
      makeTip("resilience-tip", "resilience"),
    ];
    const kept = filterGeneratedTipsByAdoptionSignal(generated, input).map(
      (tip) => tip.id
    );

    expect(kept).toEqual(["cost-tip"]);
  });

  it("does not drop a warranted resilience tip when a frustration peak exists", () => {
    const input = makeInput({
      recentEvents: [
        frustrationUserEvent("STOP. this is STILL broken, again?? just STOP"),
      ],
    });

    const generated: AgentCoachingTip[] = [
      makeTip("resilience-tip", "resilience"),
    ];
    const kept = filterGeneratedTipsByAdoptionSignal(generated, input);

    expect(kept.map((tip) => tip.id)).toEqual(["resilience-tip"]);
  });

  const LEVER_BOUNDARY_CASES: LeverBoundaryCase[] = [
    {
      category: "context_management",
      lever: "context_hygiene",
      warranted: () =>
        makeInput({
          analytics: makeAnalytics({ inputTokens: 150_000, outputTokens: 0 }),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
    },
    {
      category: "token_efficiency",
      lever: "reuse",
      warranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [{ invocationCount: 1 }],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
    },
    {
      category: "accuracy",
      lever: "test_sequencing",
      warranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({
            avgDurationSec: 30,
            subagentTypes: [
              { count: 3, subagentType: "general-explore" },
            ] as WorkflowQueryData["orchestration"]["subagentTypes"],
          }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({
            avgDurationSec: 30,
            subagentTypes: [
              { count: 2, subagentType: "general-explore" },
            ] as WorkflowQueryData["orchestration"]["subagentTypes"],
          }),
        }),
    },
    {
      category: "wall_time",
      lever: "wall_time",
      warranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 600, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 599, subagentTypes: [] }),
        }),
    },
    {
      category: "cost",
      lever: "cost",
      warranted: () =>
        makeInput({
          analytics: makeAnalytics({ inputTokens: 50_000, outputTokens: 0 }),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: makeAnalytics({ inputTokens: 49_000, outputTokens: 0 }),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
    },
    {
      category: "resilience",
      lever: "resilience",
      warranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [
            frustrationUserEvent(
              "STOP. this is STILL broken, again?? just STOP"
            ),
          ],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: [],
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
    },
    {
      category: "capability_gap",
      lever: "capability_gap",
      warranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: repeatedFamilyEvents(),
          skills: [],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
      unwarranted: () =>
        makeInput({
          analytics: lowLoadAnalytics(),
          recentEvents: repeatedFamilyEvents(),
          skills: [{ invocationCount: 1 }],
          workflow: makeWorkflow({ avgDurationSec: 30, subagentTypes: [] }),
        }),
    },
  ];

  for (const boundary of LEVER_BOUNDARY_CASES) {
    it(`boundary parity for the ${boundary.lever} lever`, () => {
      const warrantedInput = boundary.warranted();
      const unwarrantedInput = boundary.unwarranted();

      const keptWhenWarranted = filterGeneratedTipsByAdoptionSignal(
        [makeTip(`gen-${boundary.category}`, boundary.category)],
        warrantedInput
      );
      expect(keptWhenWarranted.map((tip) => tip.id)).toEqual([
        `gen-${boundary.category}`,
      ]);

      const keptWhenUnwarranted = filterGeneratedTipsByAdoptionSignal(
        [makeTip(`gen-${boundary.category}`, boundary.category)],
        unwarrantedInput
      );
      expect(keptWhenUnwarranted).toHaveLength(0);

      const seedLeversWhenUnwarranted = new Set(
        buildAgentCoachingTips(unwarrantedInput).map((tip) =>
          leverForCategory(tip.category)
        )
      );
      expect(seedLeversWhenUnwarranted.has(boundary.lever)).toBe(false);
    });
  }
});

type LeverBoundaryCase = {
  category: AgentCoachingTipCategory;
  lever: ReturnType<typeof leverForCategory>;
  warranted: () => AgentCoachingInput;
  unwarranted: () => AgentCoachingInput;
};

function lowLoadAnalytics(): AnalyticsData {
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
      totalInputTokens: 8000,
      totalOutputTokens: 2000,
      windowDays: 30,
    },
    toolUsage: [{ count: 4, toolName: "Read" }],
    totalAgents: 0,
    totalEvents: 10,
    totalSessions: 10,
  } as unknown as AnalyticsData;
}

const _ALL_CATEGORIES: AgentCoachingTipCategory[] = [
  "context_management",
  "speed_of_delivery",
  "accuracy",
  "opportunity_analysis",
  "token_efficiency",
  "resilience",
  "wall_time",
  "cost",
  "capability_gap",
];

function makeInput(
  overrides: Partial<AgentCoachingInput> = {}
): AgentCoachingInput {
  return {
    analytics: makeAnalytics(),
    feedback: [],
    generatedAt: GENERATED_AT,
    recentEvents: makeEvents(),
    skills: [{ invocationCount: 4 }],
    workflow: makeWorkflow(),
    ...overrides,
  };
}

function makeAnalytics(
  opts: { inputTokens?: number; outputTokens?: number } = {}
): AnalyticsData {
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
      totalInputTokens: opts.inputTokens ?? 120_000,
      totalOutputTokens: opts.outputTokens ?? 30_000,
      windowDays: 30,
    },
    toolUsage: [
      { count: 80, toolName: "Bash" },
      { count: 20, toolName: "Agent" },
    ],
    totalAgents: 20,
    totalEvents: 1000,
    totalSessions: 10,
  } as unknown as AnalyticsData;
}

function makeWorkflow(
  opts: {
    avgDurationSec?: number;
    subagentTypes?: WorkflowQueryData["orchestration"]["subagentTypes"];
    totalSessions?: number;
  } = {}
): WorkflowQueryData {
  const totalSessions = opts.totalSessions ?? 10;
  return {
    effectiveness: [],
    orchestration: {
      compactions: { sessions: 0, total: 0 },
      mainCount: totalSessions,
      outcomes: [],
      sessionCount: totalSessions,
      subagentTypes: opts.subagentTypes ?? [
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
      avgDurationSec: opts.avgDurationSec ?? 100,
      avgSubagents: 1,
      successRate: 0.9,
      totalAgents: 20,
      totalCompactions: 0,
      totalSessions,
      totalSubagents: 12,
    },
  } as unknown as WorkflowQueryData;
}

function makeEvents(): EventWithSession[] {
  return Array.from({ length: 5 }, (_, index) => ({
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "tool_use",
    id: `event-${index}`,
    sessionId: "session-1",
    sessionName: "Nightly review",
    summary:
      "git fetch origin && mkdir -p /tmp/nrev && gh pr view 1656 --json files",
    toolName: "Bash",
  })) as unknown as EventWithSession[];
}

function repeatedFamilyEvents(): EventWithSession[] {
  const commands = [
    "rtk git status",
    "rtk git status",
    "rtk git status",
    "rtk pnpm test",
    "rtk pnpm test",
    "rtk pnpm test",
  ];
  return commands.map(
    (summary, index) =>
      ({
        agentId: null,
        createdAt: "2026-06-17T00:00:00.000Z",
        data: null,
        eventType: "tool_use",
        id: `family-event-${index}`,
        sessionId: "session-1",
        sessionName: "Repeated commands",
        summary,
        toolName: "Bash",
      }) as unknown as EventWithSession
  );
}

function frustrationUserEvent(summary: string): EventWithSession {
  return {
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "UserMessage",
    id: "user-frustration",
    sessionId: "session-1",
    sessionName: "Crash-out session",
    summary,
    toolName: null,
  } as unknown as EventWithSession;
}

function makeTip(
  id: string,
  category: AgentCoachingTipCategory
): AgentCoachingTip {
  return {
    actions: [],
    body: "LLM-generated coaching body",
    category,
    detail: {
      autoApply: "No automatic changes.",
      howToAct: ["Inspect the evidence"],
      whatThisMeans: "A provider generated this coaching tip.",
      whyThisRecommendation: "The provider used local session evidence.",
    },
    evidence: ["provider evidence"],
    experiment: "Try one follow-up.",
    id,
    title: "LLM coaching tip",
    whyItMatters: "It adapts from feedback.",
  };
}
