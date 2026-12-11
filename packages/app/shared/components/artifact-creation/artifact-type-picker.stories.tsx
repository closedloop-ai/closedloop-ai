import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import type { CreationFieldValue } from "./artifact-creation-schema";
import { ARTIFACT_TYPE_OPTIONS } from "./artifact-creation-story-fixtures";
import { ArtifactTypePicker } from "./artifact-type-picker";

function TypePickerFixture({
  initialValue,
  onChange,
}: Readonly<{
  initialValue: CreationFieldValue;
  onChange: (value: CreationFieldValue) => void;
}>) {
  const [value, setValue] = useState<CreationFieldValue>(initialValue);
  return (
    <ArtifactTypePicker
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      options={ARTIFACT_TYPE_OPTIONS}
      value={value}
    />
  );
}

const meta = {
  title: "Composites/Shared/Artifact List/Artifact Type Picker",
  component: TypePickerFixture,
  tags: ["stable"],
  args: { initialValue: null, onChange: fn() },
  argTypes: {
    initialValue: {
      control: "select",
      options: [null, "Document", "Issue", "Agentic Component", "Prototype"],
    },
    onChange: { control: false, description: "See the Actions panel." },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof TypePickerFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

const PROTOTYPE_OPTION = /Prototype/;

export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Set artifact type… Required" })
    );
    await userEvent.click(
      await screen.findByRole("option", { name: PROTOTYPE_OPTION })
    );
    await expect(args.onChange).toHaveBeenLastCalledWith("Prototype");
  },
};

export const Selected: Story = { args: { initialValue: "Issue" } };

export const DefaultDark: Story = {
  globals: { theme: "dark" },
  play: undefined,
};
