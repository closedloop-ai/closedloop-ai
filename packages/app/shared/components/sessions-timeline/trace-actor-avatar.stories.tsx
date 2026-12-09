import type { TurnActor } from "@repo/api/src/types/agent-session";
import type { Meta, StoryObj } from "@storybook/react";
import { TraceActorAvatar } from "./trace-actor-avatar";

const namedActor: TurnActor = {
  color: "",
  human: "Kaito",
  name: "Kaito",
  sessionId: "session-review",
};

const harnessActor: TurnActor = {
  color: "",
  harness: "claude",
  human: null,
  name: null,
  sessionId: "session-build",
};

const meta = {
  title: "Composites v1.0/Branches/Branch Trace Actor Avatar",
  component: TraceActorAvatar,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  args: {
    actor: namedActor,
  },
} satisfies Meta<typeof TraceActorAvatar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NamedActor: Story = {};

export const HarnessFallback: Story = {
  args: {
    actor: harnessActor,
  },
};
