import {
  GitHubMark,
  GoogleGlyph,
} from "@repo/design-system/components/ui/brand-icons";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Primitives v1.0/Content/Brand Icons",
  component: GoogleGlyph,
  tags: ["deprecated", "autodocs"],
  argTypes: {},
} satisfies Meta<typeof GoogleGlyph>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Google: Story = {
  render: () => <GoogleGlyph />,
};

export const GitHub: Story = {
  render: () => <GitHubMark />,
};

export const Sized: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <GoogleGlyph height={32} width={32} />
      <GitHubMark height={32} width={32} />
    </div>
  ),
};
