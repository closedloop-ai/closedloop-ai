import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import { sessionMeshImpactFixture } from "./session-mesh-impact.fixture";
import { SessionMeshImpactCard } from "./session-mesh-impact-row";

// Preview: session-mesh-v1 is off in production.
const meta = {
  title: "Composites/Dashboard/Session Mesh Impact Row",
  component: SessionMeshImpactCard,
  tags: ["preview"],
  parameters: { layout: "padded" },
  args: {
    data: sessionMeshImpactFixture(),
    isLoading: false,
    isError: false,
    onRetry: fn(),
  },
  argTypes: {
    data: {
      control: false,
      description:
        "Reconciled display fixture; API suites prove its production attribution.",
    },
    isLoading: { control: "boolean" },
    isError: { control: "boolean" },
    onRetry: {
      control: false,
      description: "Calls the parent summary query retry.",
    },
  },
} satisfies Meta<typeof SessionMeshImpactCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Loading: Story = { args: { data: undefined, isLoading: true } };
export const Unavailable: Story = { args: { data: undefined, isError: true } };
export const Stale: Story = {
  args: { data: { ...sessionMeshImpactFixture(), stale: true } },
};
export const MissingPricing: Story = {
  args: {
    data: {
      ...sessionMeshImpactFixture(),
      metrics: {
        ...sessionMeshImpactFixture().metrics,
        estimatedAvoidedCostUsd: {
          value: null,
          observations: 2,
          completeObservations: 1,
        },
      },
    },
  },
};
export const MeasuredZero: Story = {
  args: {
    data: {
      ...sessionMeshImpactFixture(),
      metrics: {
        ...sessionMeshImpactFixture().metrics,
        messages: { value: 0, observations: 0, completeObservations: 0 },
        collisions: { value: 0, observations: 0, completeObservations: 0 },
      },
    },
  },
};
