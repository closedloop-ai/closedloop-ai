import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { Meta, StoryObj } from "@storybook/react";
import {
  SessionTimelineSummary,
  type SessionTimelineSummarySession,
} from "./session-timeline-summary";

const ENDED_AT = new Date("2026-03-02T12:30:00Z");
const STARTED_AT = new Date("2026-03-02T10:13:00Z");

const baseSession: SessionTimelineSummarySession = {
  cacheReadTokens: 480_000,
  cacheWriteTokens: 120_000,
  endedAt: ENDED_AT,
  estimatedCost: 12.5,
  inputTokens: 1_400_000,
  model: "claude-sonnet-4",
  outputTokens: 100_000,
  startedAt: STARTED_AT,
  status: SESSION_STATUS.INACTIVE,
  turns: 42,
};

const meta: Meta<typeof SessionTimelineSummary> = {
  component: SessionTimelineSummary,
  decorators: [
    (Story) => (
      <div className="sd3-act-head w-[560px]">
        <h2 className="sd3-act-title">Session Timeline</h2>
        <Story />
      </div>
    ),
  ],
  title: "Composites v1.0/Agents/Detail/Session Timeline Summary",
  tags: ["deprecated"],
};

export default meta;

type Story = StoryObj<typeof SessionTimelineSummary>;

export const AllFactsPresent: Story = {
  args: { session: baseSession },
};

export const CostUnavailable: Story = {
  args: {
    session: { ...baseSession, estimatedCost: 0, model: null },
  },
};

export const TokensUnavailable: Story = {
  args: {
    session: {
      ...baseSession,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
      inputTokens: 0,
      outputTokens: 0,
      turns: 1,
    },
  },
};

export const GenuineZeroCost: Story = {
  args: {
    session: { ...baseSession, billingMode: "pro", estimatedCost: 0 },
  },
};

export const StillRunning: Story = {
  args: {
    session: {
      ...baseSession,
      endedAt: null,
      estimatedCost: 3.2,
      startedAt: new Date(Date.now() - 77 * 60_000),
      status: SESSION_STATUS.ACTIVE,
    },
  },
};

export const LongRunningSession: Story = {
  args: {
    session: {
      ...baseSession,
      endedAt: new Date(ENDED_AT.getTime() + 9 * 24 * 60 * 60_000),
      estimatedCost: 486.21,
      inputTokens: 41_000_000,
    },
  },
};

export const NarrowContainer: Story = {
  args: { session: baseSession },
  decorators: [
    (Story) => (
      <div className="sd3-act-head w-[300px]">
        <h2 className="sd3-act-title">Session Timeline</h2>
        <Story />
      </div>
    ),
  ],
};

export const NarrowContainerLongRun: Story = {
  args: {
    session: {
      ...baseSession,
      endedAt: new Date(ENDED_AT.getTime() + 9 * 24 * 60 * 60_000),
      estimatedCost: 486.21,
      inputTokens: 41_000_000,
    },
  },
  decorators: [
    (Story) => (
      <div className="sd3-act-head w-[300px]">
        <h2 className="sd3-act-title">Session Timeline</h2>
        <Story />
      </div>
    ),
  ],
};

export const TokensUntrustworthy: Story = {
  args: {
    session: { ...baseSession, inputTokens: -1, outputTokens: 0 },
  },
};

export const DurationUnmeasurable: Story = {
  args: {
    session: { ...baseSession, endedAt: null, startedAt: null },
  },
};
