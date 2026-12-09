import { Calendar } from "@repo/design-system/components/ui/calendar";
import type { Meta, StoryObj } from "@storybook/react";
import { addDays } from "date-fns/addDays";
import { action } from "storybook/actions";

const REFERENCE_DATE = new Date(2025, 5, 11);

const meta = {
  title: "Primitives v1.0/Inputs/Calendar",
  component: Calendar,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    mode: {
      control: { type: "select" },
      options: ["single", "multiple", "range"],
    },
  },
  args: {
    mode: "single",
    selected: REFERENCE_DATE,
    defaultMonth: REFERENCE_DATE,
    today: REFERENCE_DATE,
    onSelect: action("onDayClick"),
    className: "rounded-md border w-fit",
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof Calendar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Multiple: Story = {
  args: {
    min: 1,
    selected: [
      REFERENCE_DATE,
      addDays(REFERENCE_DATE, 2),
      addDays(REFERENCE_DATE, 8),
    ],
    mode: "multiple",
  },
};

export const Range: Story = {
  args: {
    selected: {
      from: REFERENCE_DATE,
      to: addDays(REFERENCE_DATE, 7),
    },
    mode: "range",
  },
};

export const Disabled: Story = {
  args: {
    disabled: [
      addDays(REFERENCE_DATE, 1),
      addDays(REFERENCE_DATE, 2),
      addDays(REFERENCE_DATE, 3),
      addDays(REFERENCE_DATE, 5),
    ],
  },
};

export const MultipleMonths: Story = {
  args: {
    numberOfMonths: 2,
    showOutsideDays: false,
  },
};
