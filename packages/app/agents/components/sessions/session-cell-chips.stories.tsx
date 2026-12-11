import type { Meta, StoryObj } from "@storybook/react";
import { AutonomyChip, HarnessChip, ModelChip } from "./session-cell-chips";

const meta: Meta = {
  title: "Composites v1.0/Sessions/Session Cell Chips",
  tags: ["deprecated"],
};

export default meta;

type Story = StoryObj;

export const HarnessPills: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <HarnessChip harness="claude" />
      <HarnessChip harness="codex" />
      <HarnessChip harness="cursor" />
      <HarnessChip harness="copilot" />
      <HarnessChip harness="opencode" />
      <HarnessChip harness="some-new-harness" />
    </div>
  ),
};

export const ModelPills: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <ModelChip model="claude-opus-4-8" />
      <ModelChip model="claude-sonnet-5" />
      <ModelChip model="claude-fable-5" />
      <ModelChip model="gpt-5.5" />
      <ModelChip model="gpt-5-codex" />
      <ModelChip model="gemini-3-pro" />
      <ModelChip model="unknown-model-2026" />
    </div>
  ),
};

export const AutonomyPills: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <AutonomyChip autonomy={84} />
      <AutonomyChip autonomy={50} />
      <AutonomyChip autonomy={12} />
    </div>
  ),
};

export const RowPairing: Story = {
  render: () => (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <HarnessChip harness="claude" />
        <ModelChip model="claude-opus-4-8" />
        <AutonomyChip autonomy={84} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <HarnessChip harness="codex" />
        <ModelChip model="gpt-5.5" />
        <AutonomyChip autonomy={92} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <HarnessChip harness="cursor" />
        <ModelChip model="gemini-3-pro" />
        <AutonomyChip autonomy={50} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <HarnessChip harness="a-very-long-unrecognized-harness-id" />
        <ModelChip model="unknown-model-2026" />
        <AutonomyChip autonomy={12} />
      </div>
    </div>
  ),
};
