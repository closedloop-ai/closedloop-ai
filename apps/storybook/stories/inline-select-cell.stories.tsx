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
import { fn } from "storybook/test";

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

const LABELS: InlineSelectOption[] = [
  { value: "infra", label: "Infra" },
  { value: "ux", label: "UX" },
  { value: "docs", label: "Docs" },
];

const meta = {
  title: "Composites v1.0/Data Display/Inline Select Cell",
  component: InlineSelectCell,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    label: { control: "text" },
    value: {
      control: "select",
      options: [...PRIORITIES.map((option) => option.value), "", "archived"],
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
};

export const Variants: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-96 grid-cols-[7rem_auto] items-center gap-x-6 gap-y-3 text-muted-foreground text-sm">
      <span>Priority</span>
      <ControlledSelect label="Priority" options={PRIORITIES} value="urgent" />
      <span>Owner</span>
      <ControlledSelect label="Owner" options={OWNERS} value="pb" />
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
};

export const UnknownAndOverflow: Story = {
  tags: ["!manifest"],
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
