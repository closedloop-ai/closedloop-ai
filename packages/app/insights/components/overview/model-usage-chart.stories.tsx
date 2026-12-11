import { CHART_DISTINGUISHABLE_SERIES_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";
import type { TimeSeries } from "@repo/api/src/types/insights";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { ModelUsageChart } from "./model-usage-chart";

const DAYS = 14;
const FIRST_DAY = Date.parse("2026-06-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function dayLabel(offset: number): string {
  return new Date(FIRST_DAY + offset * DAY_MS).toISOString().slice(0, 10);
}

const MODEL_NAMES = [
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

function modelSeries(count: number, scale = 1): TimeSeries {
  const names = Array.from({ length: count }, (_unused, index) =>
    index < MODEL_NAMES.length ? MODEL_NAMES[index] : `custom-model-${index}`
  );
  return {
    series: names.map((name) => ({ key: name, label: name })),
    points: Array.from({ length: DAYS }, (_unused, day) => ({
      date: dayLabel(day),
      values: Object.fromEntries(
        names.map((name, index) => [
          name,
          Number(
            ((count - index) * scale * (1 + Math.sin(day / 3) * 0.15)).toFixed(
              2
            )
          ),
        ])
      ),
    })),
  };
}

const REALISTIC_SPEND = modelSeries(7, 0.9);
const REALISTIC_TOKENS = modelSeries(7, 120_000);

const MANY_SPEND = modelSeries(17, 0.9);
const MANY_TOKENS = modelSeries(17, 120_000);

const BOUNDARY_SPEND = modelSeries(11, 0.9);

function CardFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="max-w-4xl p-6">
      <div className="h-[340px] rounded-lg border bg-card p-4">{children}</div>
    </div>
  );
}

const storyDecorator: Decorator = (Story) => (
  <CardFrame>
    <Story />
  </CardFrame>
);

const meta = {
  title: "Composites v1.0/Insights/Model Usage Chart",
  component: ModelUsageChart,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  args: { series: REALISTIC_SPEND, tokenSeries: REALISTIC_TOKENS },
  decorators: [storyDecorator],
} satisfies Meta<typeof ModelUsageChart>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ManySeriesCapped: Story = {
  args: { series: MANY_SPEND, tokenSeries: MANY_TOKENS },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

export const CappedAtBoundary: Story = {
  args: { series: BOUNDARY_SPEND, tokenSeries: undefined },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

export const ProviderGrouped: Story = {
  args: { series: MANY_SPEND, tokenSeries: MANY_TOKENS },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

export const Loading: Story = {
  args: { series: undefined, tokenSeries: undefined },
};

export const TokensUnavailable: Story = {
  args: { series: REALISTIC_SPEND, tokenSeries: undefined },
};

const MODEL_NAMED_OTHER_SPEND: TimeSeries = {
  series: [
    {
      key: "claude-opus-4-5",
      label: "claude-opus-4-5",
    },
    {
      key: "gpt-5.4",
      label: "gpt-5.4",
    },
    {
      key: "other",
      label: "other",
    },
    {
      key: "claude-sonnet-4-6",
      label: "claude-sonnet-4-6",
    },
    {
      key: "gpt-5.1-codex",
      label: "gpt-5.1-codex",
    },
    {
      key: "claude-haiku-4-5",
      label: "claude-haiku-4-5",
    },
    {
      key: "__otherModels",
      label: "Other models",
    },
  ],
  points: [
    {
      date: "2026-06-01",
      values: {
        "claude-opus-4-5": 120,
        "gpt-5.4": 90,
        other: 75,
        "claude-sonnet-4-6": 60,
        "gpt-5.1-codex": 45,
        "claude-haiku-4-5": 30,
        __otherModels: 12,
      },
    },
    {
      date: "2026-06-02",
      values: {
        "claude-opus-4-5": 125.89,
        "gpt-5.4": 94.42,
        other: 78.68,
        "claude-sonnet-4-6": 62.94,
        "gpt-5.1-codex": 47.21,
        "claude-haiku-4-5": 31.47,
        __otherModels: 12.59,
      },
    },
    {
      date: "2026-06-03",
      values: {
        "claude-opus-4-5": 131.13,
        "gpt-5.4": 98.35,
        other: 81.96,
        "claude-sonnet-4-6": 65.57,
        "gpt-5.1-codex": 49.17,
        "claude-haiku-4-5": 32.78,
        __otherModels: 13.11,
      },
    },
    {
      date: "2026-06-04",
      values: {
        "claude-opus-4-5": 135.15,
        "gpt-5.4": 101.36,
        other: 84.47,
        "claude-sonnet-4-6": 67.57,
        "gpt-5.1-codex": 50.68,
        "claude-haiku-4-5": 33.79,
        __otherModels: 13.51,
      },
    },
    {
      date: "2026-06-05",
      values: {
        "claude-opus-4-5": 137.49,
        "gpt-5.4": 103.12,
        other: 85.93,
        "claude-sonnet-4-6": 68.75,
        "gpt-5.1-codex": 51.56,
        "claude-haiku-4-5": 34.37,
        __otherModels: 13.75,
      },
    },
    {
      date: "2026-06-06",
      values: {
        "claude-opus-4-5": 137.92,
        "gpt-5.4": 103.44,
        other: 86.2,
        "claude-sonnet-4-6": 68.96,
        "gpt-5.1-codex": 51.72,
        "claude-haiku-4-5": 34.48,
        __otherModels: 13.79,
      },
    },
    {
      date: "2026-06-07",
      values: {
        "claude-opus-4-5": 136.37,
        "gpt-5.4": 102.28,
        other: 85.23,
        "claude-sonnet-4-6": 68.18,
        "gpt-5.1-codex": 51.14,
        "claude-haiku-4-5": 34.09,
        __otherModels: 13.64,
      },
    },
    {
      date: "2026-06-08",
      values: {
        "claude-opus-4-5": 133.02,
        "gpt-5.4": 99.76,
        other: 83.13,
        "claude-sonnet-4-6": 66.51,
        "gpt-5.1-codex": 49.88,
        "claude-haiku-4-5": 33.25,
        __otherModels: 13.3,
      },
    },
    {
      date: "2026-06-09",
      values: {
        "claude-opus-4-5": 128.23,
        "gpt-5.4": 96.17,
        other: 80.14,
        "claude-sonnet-4-6": 64.12,
        "gpt-5.1-codex": 48.09,
        "claude-haiku-4-5": 32.06,
        __otherModels: 12.82,
      },
    },
    {
      date: "2026-06-10",
      values: {
        "claude-opus-4-5": 122.54,
        "gpt-5.4": 91.91,
        other: 76.59,
        "claude-sonnet-4-6": 61.27,
        "gpt-5.1-codex": 45.95,
        "claude-haiku-4-5": 30.64,
        __otherModels: 12.25,
      },
    },
    {
      date: "2026-06-11",
      values: {
        "claude-opus-4-5": 116.57,
        "gpt-5.4": 87.43,
        other: 72.86,
        "claude-sonnet-4-6": 58.28,
        "gpt-5.1-codex": 43.71,
        "claude-haiku-4-5": 29.14,
        __otherModels: 11.66,
      },
    },
    {
      date: "2026-06-12",
      values: {
        "claude-opus-4-5": 110.98,
        "gpt-5.4": 83.23,
        other: 69.36,
        "claude-sonnet-4-6": 55.49,
        "gpt-5.1-codex": 41.62,
        "claude-haiku-4-5": 27.74,
        __otherModels: 11.1,
      },
    },
    {
      date: "2026-06-13",
      values: {
        "claude-opus-4-5": 106.38,
        "gpt-5.4": 79.78,
        other: 66.49,
        "claude-sonnet-4-6": 53.19,
        "gpt-5.1-codex": 39.89,
        "claude-haiku-4-5": 26.59,
        __otherModels: 10.64,
      },
    },
    {
      date: "2026-06-14",
      values: {
        "claude-opus-4-5": 103.28,
        "gpt-5.4": 77.46,
        other: 64.55,
        "claude-sonnet-4-6": 51.64,
        "gpt-5.1-codex": 38.73,
        "claude-haiku-4-5": 25.82,
        __otherModels: 10.33,
      },
    },
  ],
};

export const ModelNamedOther: Story = {
  args: {
    series: MODEL_NAMED_OTHER_SPEND,
    tokenSeries: undefined,
  },
};
