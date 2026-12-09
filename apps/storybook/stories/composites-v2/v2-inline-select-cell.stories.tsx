import {
  Avatar,
  AvatarFallback,
} from "@repo/design-system/components/ui/avatar";
import {
  InlineMultiSelectCell,
  InlineSelectCell,
  type InlineSelectCellProps,
  type InlineSelectOption,
} from "@repo/design-system/components/ui/inline-select-cell";
import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const PRIORITIES: InlineSelectOption[] = [
  {
    value: "urgent",
    label: "Urgent",
    chipClassName:
      "border-transparent bg-destructive text-destructive-foreground",
  },
  {
    value: "high",
    label: "High",
    chipClassName: "border-transparent bg-chart-5 text-white",
  },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

const OWNERS: InlineSelectOption[] = [
  {
    value: "ae",
    label: "Ottilie Eastwick",
    adornment: <Initials initials="AE" />,
  },
  {
    value: "pb",
    label: "Pascoe Birchall",
    adornment: <Initials initials="PB" />,
  },
  { value: "sc", label: "Sam Chen", adornment: <Initials initials="SC" /> },
];

const STATUSES: InlineSelectOption[] = [
  { value: "open", label: "Open" },
  { value: "in-progress", label: "In progress" },
  { value: "done", label: "Done" },
];

const LABELS: InlineSelectOption[] = [
  { value: "infra", label: "Infra" },
  { value: "ux", label: "UX" },
  { value: "docs", label: "Docs" },
];

const meta = {
  title: "Composites/Shared/Artifact List/Inline Select Cell",
  component: InlineSelectCell,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    label: { control: "text" },
    value: {
      control: "select",
      options: ["urgent", "high", "medium", "low", "", "archived"],
    },
    options: { control: false },
    readOnly: { control: "boolean" },
    className: { control: false },
  },
  args: {
    label: "Priority",
    value: "urgent",
    options: PRIORITIES,
    onCommit: fn(),
  },
} satisfies Meta<typeof InlineSelectCell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => <ControlledSelect {...args} />,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit Priority, currently Urgent" })
    );
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "High" })
    );
    await expect(args.onCommit).toHaveBeenCalledWith("high");
    await expect(
      await canvas.findByRole("button", {
        name: "Edit Priority, currently High",
      })
    ).toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: { value: "" },
  render: (args) => <ControlledSelect {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Set Priority" }));
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "Low" })
    );
    await expect(
      await canvas.findByRole("button", {
        name: "Edit Priority, currently Low",
      })
    ).toBeInTheDocument();
  },
};

export const ReadOnly: Story = {
  args: { readOnly: true, value: "high" },
  render: (args) => <ControlledSelect {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("High")).toBeInTheDocument();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const Variants: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[7rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Priority</span>
      <ControlledSelect label="Priority" options={PRIORITIES} value="urgent" />
      <span>Status</span>
      <ControlledSelect label="Status" options={STATUSES} value="in-progress" />
      <span>Owner</span>
      <ControlledSelect label="Owner" options={OWNERS} value="pb" />
      <span>Owners (multi)</span>
      <ControlledMulti label="Owners" options={OWNERS} values={["ae", "sc"]} />
      <span>Empty</span>
      <ControlledSelect label="Owner" options={OWNERS} value="" />
      <span>Read-only</span>
      <ControlledSelect
        label="Priority"
        options={PRIORITIES}
        readOnly
        value="high"
      />
      <span>Labels (multi)</span>
      <ControlledMulti
        label="Labels"
        options={LABELS}
        values={["infra", "ux"]}
      />
      <span>Labels, empty</span>
      <ControlledMulti label="Labels" options={LABELS} values={[]} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit Labels, currently Infra, UX" })
    );
    await userEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Docs" })
    );
    await userEvent.keyboard("{Escape}");
    await expect(
      await canvas.findByRole("button", {
        name: "Edit Labels, currently Infra, UX, Docs",
      })
    ).toBeInTheDocument();
  },
};

export const UnknownAndOverflow: Story = {
  tags: ["!manifest"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", {
        name: "Edit Priority, currently archived (unknown)",
      })
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", {
        name: "Edit Labels, currently Infra, retired (unknown)",
      })
    ).toBeInTheDocument();
  },
  render: () => (
    <div className="grid w-96 grid-cols-[9rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Unknown value</span>
      <ControlledSelect
        label="Priority"
        options={PRIORITIES}
        value="archived"
      />
      <span>Unknown in a set</span>
      <ControlledMulti
        label="Labels"
        options={LABELS}
        values={["infra", "retired"]}
      />
      <span>Narrow column</span>
      <div className="w-24">
        <ControlledMulti
          label="Labels"
          options={LABELS}
          values={["infra", "ux", "docs"]}
        />
      </div>
    </div>
  ),
};

export const WriteRejects: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[7rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Single</span>
      <InlineSelectCell
        label="Priority"
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        options={PRIORITIES}
        value="urgent"
      />
      <span>Multi</span>
      <InlineMultiSelectCell
        label="Labels"
        onCommit={() => Promise.reject(new Error("the server refused it"))}
        options={LABELS}
        values={["infra"]}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit Priority, currently Urgent" })
    );
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "High" })
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Edit Priority, currently Urgent" })
      ).toBeInTheDocument()
    );
  },
};

export const Dark: Story = {
  ...Variants,
  globals: { theme: "dark" },
};

function Initials({ initials }: { initials: string }) {
  return (
    <Avatar className="size-5">
      <AvatarFallback className="text-[9px]">{initials}</AvatarFallback>
    </Avatar>
  );
}

function ControlledSelect({
  value: initialValue,
  onCommit,
  ...rest
}: Omit<InlineSelectCellProps, "onCommit" | "value"> & {
  onCommit?: InlineSelectCellProps["onCommit"];
  value: string;
}) {
  const [value, setValue] = useState(initialValue);
  useEffect(() => setValue(initialValue), [initialValue]);
  return (
    <InlineSelectCell
      {...rest}
      onCommit={(next) => {
        setValue(next);
        onCommit?.(next);
      }}
      value={value}
    />
  );
}

function ControlledMulti({
  values: initialValues,
  ...rest
}: {
  label: string;
  options: readonly InlineSelectOption[];
  values: readonly string[];
}) {
  const [values, setValues] = useState(initialValues);
  return (
    <InlineMultiSelectCell {...rest} onCommit={setValues} values={values} />
  );
}
