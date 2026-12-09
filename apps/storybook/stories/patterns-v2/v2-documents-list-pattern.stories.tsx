import type { Meta, StoryObj } from "@storybook/react";
import {
  artifactListDark,
  artifactListDefault,
  artifactListNarrow,
  artifactListPatternMeta,
} from "./artifact-list-pattern-stories";

const meta = {
  ...artifactListPatternMeta,
  title: "Patterns/Artifacts/Documents/Documents List",
  tags: ["preview"],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = artifactListDefault;

export const Narrow: Story = artifactListNarrow;

export const Dark: Story = artifactListDark;
