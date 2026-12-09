import { CHART_DISTINGUISHABLE_SERIES_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import {
  agentComponentTokenTrendKeys,
  tokenTrendQueryData,
} from "../../hooks/use-agent-component-token-trend";
import { TokenTrendChart } from "./token-trend-chart";

const SLUG = "subagent::orchestrator";
const OTHER_SLUG = "subagent::never-seeded";

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_DAY = Date.parse("2026-06-01T09:00:00.000Z");

function makePoint(
  dayOffset: number,
  model: string,
  overrides: Partial<TokenTrendPoint> = {}
): TokenTrendPoint {
  return {
    sessionId: `session-${model}-${dayOffset}`,
    sessionStartedAt: new Date(FIRST_DAY + dayOffset * DAY_MS).toISOString(),
    model,
    inputTokens: 12_000 + dayOffset * 900,
    outputTokens: 3400 + dayOffset * 260,
    cacheReadTokens: 5600,
    cacheWriteTokens: 1200,
    estimatedCostUsd: 0.42 + dayOffset * 0.05,
    runtimeMs: 240_000 + dayOffset * 15_000,
    componentInvocations: 3,
    componentErrorCount: 0,
    ...overrides,
  };
}

const populatedTrend: TokenTrendResponse = {
  slug: SLUG,
  models: ["claude-opus-4-5", "gpt-5"],
  points: Array.from({ length: 14 }, (_unused, day) => day).flatMap((day) => [
    makePoint(day, "claude-opus-4-5"),
    makePoint(day, "gpt-5", {
      inputTokens: 4200 + day * 300,
      outputTokens: 1100 + day * 80,
      estimatedCostUsd: 0.11 + day * 0.02,
    }),
  ]),
};

const trendWithoutCost: TokenTrendResponse = {
  slug: SLUG,
  models: ["claude-opus-4-5"],
  points: Array.from({ length: 10 }, (_unused, day) =>
    makePoint(day, "claude-opus-4-5", {
      estimatedCostUsd: Number.NaN,
    })
  ),
};

const emptyTrend: TokenTrendResponse = {
  slug: SLUG,
  models: [],
  points: [],
};

const MANY_MODEL_NAMES = [
  "claude-opus-4-5",
  "gpt-5.4",
  "claude-sonnet-4-5",
  "gemini-3-pro",
  "gpt-5-mini",
  "claude-haiku-4",
  "llama-4-405b",
  "mistral-large-3",
  "gemini-3-flash",
  "grok-4",
  "deepseek-v4",
  "qwen-3-max",
  "command-r-plus-2",
  "phi-5",
  "gpt-4.1-legacy",
  "claude-opus-4-1",
  "titan-text-premier",
];

function manyModelTrend(count: number): TokenTrendResponse {
  const models = Array.from({ length: count }, (_unused, index) =>
    index < MANY_MODEL_NAMES.length
      ? MANY_MODEL_NAMES[index]
      : `custom-model-${index}`
  );
  return {
    slug: SLUG,
    models,
    points: Array.from({ length: 14 }, (_unused, day) => day).flatMap((day) =>
      models.map((model, index) =>
        makePoint(day, model, {
          inputTokens: (count - index) * 9000,
          outputTokens: (count - index) * 2200,
          estimatedCostUsd: (count - index) * 0.08,
        })
      )
    ),
  };
}

const manyModelsTrend = manyModelTrend(17);

const boundaryModelsTrend = manyModelTrend(11);

const versions: AgentComponentDetail["versions"] = [
  {
    hash: "abc1234def5678",
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-08T00:00:00.000Z",
    isCurrent: true,
    content: "You are an expert orchestrator agent.",
  },
  {
    hash: "0999888777666",
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content: "You are an orchestrator agent.",
  },
];

const usageSessions: AgentComponentDetail["usageSessions"] =
  populatedTrend.points.map((point, index) => ({
    sessionId: point.sessionId,
    invocationCount: 1,
    versionHash: index < 10 ? "0999888777666" : "abc1234def5678",
  }));

function PanelFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="max-w-5xl p-6">{children}</div>;
}

const storyDecorator: Decorator = (Story) => (
  <PanelFrame>
    <Story />
  </PanelFrame>
);

const meta = {
  title: "Composites v1.0/Agents/Workspace/Token Trend Chart",
  tags: ["deprecated"],
  component: TokenTrendChart,
  parameters: {
    layout: "fullscreen",
    appCore: {
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(populatedTrend),
        ],
      ],
    },
  },
  args: {
    slug: SLUG,
    versions: [],
    usageSessions: [],
    sessions: 14,
  },
  decorators: [storyDecorator],
} satisfies Meta<typeof TokenTrendChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PopulatedWithVersionMarkers: Story = {
  args: { versions, usageSessions },
};

export const Loading: Story = {
  args: { slug: OTHER_SLUG },
};

export const EmptyNoSessions: Story = {
  args: { sessions: 0, usageSessions: [] },
  parameters: {
    appCore: {
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(emptyTrend),
        ],
      ],
    },
  },
};

export const EmptyAttributed: Story = {
  args: { sessions: 14 },
  parameters: {
    appCore: {
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(emptyTrend),
        ],
      ],
    },
  },
};

export const EmptyUnknownSessionCount: Story = {
  args: { sessions: null, usageSessions: [] },
  parameters: {
    appCore: {
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(emptyTrend),
        ],
      ],
    },
  },
};

export const EmptyAttributedOnCostToggle: Story = {
  args: { sessions: 10 },
  parameters: {
    appCore: {
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(trendWithoutCost),
        ],
      ],
    },
  },
};

export const ManySeriesCapped: Story = {
  args: { versions, usageSessions },
  parameters: {
    appCore: {
      enabledFlags: [],
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(manyModelsTrend),
        ],
      ],
    },
  },
};

export const CappedAtBoundary: Story = {
  parameters: {
    appCore: {
      enabledFlags: [],
      queryData: [
        [
          agentComponentTokenTrendKeys.detail(SLUG),
          tokenTrendQueryData(boundaryModelsTrend),
        ],
      ],
    },
  },
};
