import {
  PRIORITY_LABELS,
  PRIORITY_OPTIONS_HIGHEST_FIRST,
} from "@repo/app/shared/lib/priority-constants";
import { USER_SELECT_LOADING_LABEL } from "@repo/design-system/components/ui/user-select-popover";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import {
  type CreationChoiceField,
  CreationFieldPlacement,
  type CreationFieldValue,
} from "./artifact-creation-schema";
import { ARTIFACT_TYPE_OPTIONS } from "./artifact-creation-story-fixtures";
import { CreationFieldPill } from "./creation-field-pill";

function PillFixture({
  clearable,
  initialValue,
  loading,
  multiple,
  numberShortcuts,
  onChange,
  readOnly,
  required,
}: Readonly<{
  clearable: boolean;
  initialValue: CreationFieldValue;
  loading: boolean;
  multiple: boolean;
  numberShortcuts: boolean;
  onChange: (value: CreationFieldValue) => void;
  readOnly: boolean;
  required: boolean;
}>) {
  const [value, setValue] = useState<CreationFieldValue>(initialValue);
  const shared = { clearable, multiple, readOnly, required };
  const field: CreationChoiceField = numberShortcuts
    ? {
        ...shared,
        id: "priority",
        kind: "choice",
        label: "Priority",
        numberShortcuts: true,
        options: PRIORITY_OPTIONS_HIGHEST_FIRST.map((priority) => ({
          label: PRIORITY_LABELS[priority],
          value: priority,
        })),
        placement: CreationFieldPlacement.Property,
        searchLabel: "Set priority…",
      }
    : {
        ...shared,
        id: "artifact-type",
        kind: "choice",
        isLoading: loading,
        label: "Artifact type",
        options: loading ? [] : ARTIFACT_TYPE_OPTIONS,
        placement: CreationFieldPlacement.Property,
        searchLabel: "Set artifact type…",
      };
  return (
    <CreationFieldPill
      field={field}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      value={value}
    />
  );
}

const meta = {
  title: "Composites/Shared/Artifact List/Creation Field Pill",
  component: PillFixture,
  tags: ["stable"],
  args: {
    clearable: false,
    initialValue: null,
    loading: false,
    multiple: false,
    numberShortcuts: false,
    onChange: fn(),
    readOnly: false,
    required: false,
  },
  argTypes: {
    clearable: {
      control: "boolean",
      description: "Picking the checked option again clears the field.",
    },
    initialValue: { control: false, description: "Set per story." },
    loading: {
      control: "boolean",
      description: "The options are still being read; open the menu to see.",
    },
    multiple: { control: "boolean" },
    numberShortcuts: {
      control: "boolean",
      description:
        "A short fixed list (Priority): numbered options, picked by digit.",
    },
    onChange: { control: false, description: "See the Actions panel." },
    readOnly: { control: "boolean" },
    required: {
      control: "boolean",
      description: "Marked until a value is chosen.",
    },
  },
  parameters: { layout: "centered" },
} satisfies Meta<typeof PillFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

const ISSUE_OPTION = /Issue/;
const PROTOTYPE_OPTION = /Prototype/;
const HIGH_OPTION = /High/;

export const Default: Story = {};

export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Set artifact type…" })
    );
    await expect(
      await screen.findByText(USER_SELECT_LOADING_LABEL)
    ).toBeInTheDocument();
  },
};

export const Selected: Story = { args: { initialValue: "Document" } };

export const Required: Story = { args: { required: true } };

export const MultiSelect: Story = {
  args: { initialValue: ["Document", "Issue"], multiple: true },
};

export const Clearable: Story = {
  args: { clearable: true, initialValue: "Issue" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Set artifact type…" })
    );
    await userEvent.click(
      await screen.findByRole("option", { name: ISSUE_OPTION })
    );
    await expect(args.onChange).toHaveBeenLastCalledWith(null);
    await userEvent.keyboard("{Escape}");
    await expect(
      canvas.getByRole("button", { name: "Set artifact type…" })
    ).toHaveTextContent("Artifact type");
  },
};

export const ReadOnly: Story = {
  args: { initialValue: "Document", readOnly: true },
};

export const KeyboardSelection: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Set artifact type…" }).focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("option", { name: PROTOTYPE_OPTION });
    await userEvent.keyboard("4");
    await expect(screen.getByRole("combobox")).toHaveValue("4");
    await expect(args.onChange).not.toHaveBeenCalled();
    await userEvent.keyboard("{Backspace}Proto{Enter}");
    await expect(args.onChange).toHaveBeenLastCalledWith("Prototype");
  },
};

export const NumberShortcuts: Story = {
  args: { numberShortcuts: true },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Set priority…" }).focus();
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("option", { name: HIGH_OPTION });
    await userEvent.keyboard("2");
    await expect(args.onChange).toHaveBeenLastCalledWith(
      PRIORITY_OPTIONS_HIGHEST_FIRST[1]
    );
  },
};

export const DefaultDark: Story = { globals: { theme: "dark" } };
