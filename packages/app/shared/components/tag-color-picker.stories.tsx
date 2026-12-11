import type { TagColor as TagColorType } from "@repo/api/src/types/tag";
import { TAG_COLORS, TagColor } from "@repo/api/src/types/tag";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { TagColorPicker } from "./tag-color-picker";

function ControlledTagColorPicker({
  value,
  ...args
}: ComponentProps<typeof TagColorPicker>) {
  const [color, setColor] = useState<TagColorType>(value);
  return <TagColorPicker {...args} onChange={setColor} value={color} />;
}

const meta = {
  title: "Primitives v1.0/Inputs/Tag Color Picker",
  tags: ["deprecated"],
  component: TagColorPicker,
  argTypes: {
    value: { control: "select", options: TAG_COLORS },
    onChange: { control: false },
  },
  render: (args) => (
    <ControlledTagColorPicker key={remountKey(args.value)} {...args} />
  ),
} satisfies Meta<typeof TagColorPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Interactive: Story = {
  args: { value: TagColor.Blue, onChange: () => undefined },
};

export const Disabled: Story = {
  args: { value: TagColor.Pink, onChange: () => undefined, disabled: true },
};
