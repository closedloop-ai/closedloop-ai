import { PriorityBadge } from "@repo/design-system/components/ui/priority-badge";
import {
  PRIORITY_LABELS,
  PRIORITY_VALUES_HIGHEST_FIRST,
} from "@repo/design-system/lib/priority-order";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";

const WHITESPACE_NOWRAP_CLASS_PATTERN = /whitespace-nowrap/;

const meta = {
  title: "Primitives v1.0/Feedback & Status/Priority Badge",
  component: PriorityBadge,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    priority: {
      control: "select",
      options: [...PRIORITY_VALUES_HIGHEST_FIRST],
    },
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof PriorityBadge>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    priority: "MEDIUM",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(PRIORITY_LABELS.MEDIUM)).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-slot="priority-badge"]')
    ).not.toBeNull();
    await expect(canvas.queryByRole("button")).not.toBeInTheDocument();
  },
};

export const Low: Story = {
  args: {
    priority: "LOW",
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(PRIORITY_LABELS.LOW)
    ).toBeVisible();
  },
};

export const Medium: Story = {
  args: {
    priority: "MEDIUM",
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(PRIORITY_LABELS.MEDIUM)
    ).toBeVisible();
  },
};

export const High: Story = {
  args: {
    priority: "HIGH",
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(PRIORITY_LABELS.HIGH)
    ).toBeVisible();
    const badge = canvasElement.querySelector('[data-slot="priority-badge"]');
    await expect(badge?.classList.contains("text-destructive")).toBe(true);
    await expect(badge?.classList.contains("text-destructive-foreground")).toBe(
      false
    );
  },
};

export const Urgent: Story = {
  args: {
    priority: "URGENT",
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(PRIORITY_LABELS.URGENT)
    ).toBeVisible();
    const badge = canvasElement.querySelector('[data-slot="priority-badge"]');
    await expect(badge?.classList.contains("text-destructive")).toBe(true);
    await expect(badge?.classList.contains("text-destructive-foreground")).toBe(
      false
    );
  },
};

export const AllPriorities: Story = {
  tags: ["!manifest"],
  args: {
    priority: "MEDIUM",
  },
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {PRIORITY_VALUES_HIGHEST_FIRST.map((level) => (
        <PriorityBadge key={level} priority={level} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const labels = Array.from(
      canvasElement.querySelectorAll('[data-slot="priority-badge"]')
    ).map((node) => node.textContent);
    await expect(labels).toEqual(
      PRIORITY_VALUES_HIGHEST_FIRST.map((level) => PRIORITY_LABELS[level])
    );
  },
  parameters: { controls: { disable: true } },
};

export const CustomClassName: Story = {
  args: {
    className: "test-custom-badge-class",
    priority: "HIGH",
  },
  play: async ({ canvasElement }) => {
    const badge = canvasElement.querySelector('[data-slot="priority-badge"]');
    await expect(badge?.classList.contains("test-custom-badge-class")).toBe(
      true
    );
    await expect(badge?.classList.contains("rounded-full")).toBe(true);
  },
};

export const ForwardedSpanAttributes: Story = {
  args: {
    "aria-label": "High priority badge interaction sample",
    "data-slot": "priority-badge-caller-slot",
    "data-testid": "priority-badge-forwarding",
    onClick: fn(),
    onKeyDown: (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      event.currentTarget.click();
    },
    priority: "HIGH",
    role: "button",
    tabIndex: 0,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const badge = canvas.getByTestId("priority-badge-forwarding");
    await expect(badge).toHaveAccessibleName(
      "High priority badge interaction sample"
    );
    await expect(badge).toHaveAttribute(
      "data-slot",
      "priority-badge-caller-slot"
    );
    await expect(badge).toHaveAttribute("tabindex", "0");
    await userEvent.click(badge);
    await expect(args.onClick).toHaveBeenCalledOnce();
    badge.focus();
    await expect(badge).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("[Space]");
    await expect(args.onClick).toHaveBeenCalledTimes(3);
  },
};

export const Narrow: Story = {
  args: {
    priority: "URGENT",
  },
  render: (args) => (
    <div style={{ border: "1px dashed var(--border)", padding: 4, width: 56 }}>
      <PriorityBadge {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const badge = canvasElement.querySelector('[data-slot="priority-badge"]');
    await expect(badge?.className).toMatch(WHITESPACE_NOWRAP_CLASS_PATTERN);
    await expect(
      within(canvasElement).getByText(PRIORITY_LABELS.URGENT)
    ).toBeVisible();
  },
};
