import { BranchProvenance } from "@repo/api/src/types/branch";
import type { Meta, StoryObj } from "@storybook/react";
import { SessionProvenanceChip } from "./session-provenance-chip";

const meta = {
  title: "Primitives v1.0/Feedback & Status/Session Provenance Chip",
  component: SessionProvenanceChip,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  args: { provenance: BranchProvenance.Agent },
} satisfies Meta<typeof SessionProvenanceChip>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Agent: Story = {};

export const Bot: Story = {
  args: { provenance: BranchProvenance.Bot },
};

export const Human: Story = {
  args: { provenance: BranchProvenance.Human },
};

export const Unknown: Story = {
  args: { provenance: null },
};
