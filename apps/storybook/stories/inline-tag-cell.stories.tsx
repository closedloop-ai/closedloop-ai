import { TagChip } from "@repo/app/shared/components/tag-chip";
import { TAG_COLOR_PALETTE } from "@repo/app/shared/components/tag-color-picker";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  InlineTagCell,
  type InlineTagCellProps,
  type InlineTagOption,
} from "@repo/design-system/components/ui/inline-tag-cell";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const TAGS: InlineTagOption[] = [
  { value: "infra", label: "Infra" },
  { value: "ux", label: "UX" },
  { value: "docs", label: "Docs" },
];

const SEARCH: InlineTagCellProps["search"] = {
  label: "Search or create tags",
  placeholder: "Search or create tag…",
  createLabel: (query) => `Create tag “${query}”`,
  emptyMessage: "Type to find or create a tag",
};

const meta = {
  title: "Composites/Shared/Artifact List/Inline Tag Cell",
  component: InlineTagCell,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    label: { control: "text" },
    values: { control: "object" },
    readOnly: { control: "boolean" },
    options: { control: false },
    renderValues: { control: false },
    renderSelected: { control: false },
    search: { control: false },
    createdContent: { control: false },
    className: { control: false },
  },
  args: {
    label: "tags",
    values: ["infra", "ux"],
    options: TAGS,
    search: SEARCH,
    renderValues: chips,
    renderSelected: selectedChip,
    onCommit: fn(),
  },
} satisfies Meta<typeof InlineTagCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => <ControlledTags {...args} />,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit tags, currently Infra, UX" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Search or create tags" })
      ).toHaveFocus()
    );
    await userEvent.click(await screen.findByRole("option", { name: "Docs" }));
    await waitFor(() =>
      expect(args.onCommit).toHaveBeenCalledWith(["infra", "ux", "docs"])
    );
  },
};

export const Empty: Story = {
  args: { values: [] },
  render: (args) => <ControlledTags {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Set tags" })
    ).toBeInTheDocument();
  },
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  render: (args) => <ControlledTags {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const CreateTag: Story = {
  tags: ["!manifest"],
  render: (args) => <ControlledTags {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit tags, currently Infra, UX" })
    );
    await userEvent.type(
      await screen.findByRole("combobox", { name: SEARCH.label }),
      "Billing"
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Create tag “Billing”" })
    );
    await userEvent.keyboard("{Escape}");
    await expect(
      await canvas.findByRole("button", {
        name: "Edit tags, currently Infra, UX, Billing",
      })
    ).toBeInTheDocument();
  },
};

export const WriteRejects: Story = {
  tags: ["!manifest"],
  args: {
    values: ["infra"],
    onCommit: fn(() => Promise.reject(new Error("the server refused it"))),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit tags, currently Infra" })
    );
    await userEvent.click(await screen.findByRole("option", { name: "UX" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Edit tags, currently Infra" })
      ).toBeInTheDocument()
    );
  },
};

export const Dark: Story = {
  render: (args) => <ControlledTags {...args} />,
  globals: { theme: "dark" },
};

function chips(values: readonly string[]) {
  return values.map((value) => (
    <Chip key={value} size="sm" variant="outline">
      {TAGS.find((tag) => tag.value === value)?.label ?? value}
    </Chip>
  ));
}

function selectedChip(value: string, remove: () => void) {
  return (
    <TagChip
      onRemove={remove}
      tag={{
        color: TAG_COLOR_PALETTE[0].name,
        id: value,
        name: TAGS.find((tag) => tag.value === value)?.label ?? value,
      }}
    />
  );
}

function ControlledTags({
  values: initialValues,
  onCommit,
  ...rest
}: InlineTagCellProps) {
  const [values, setValues] = useState(initialValues);
  useEffect(() => setValues(initialValues), [initialValues]);
  return (
    <InlineTagCell
      {...rest}
      onCommit={(next) =>
        Promise.resolve(onCommit(next)).then(() => setValues(next))
      }
      values={values}
    />
  );
}
