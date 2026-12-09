import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import {
  PRIORITY_VALUES_HIGHEST_FIRST,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const meta = {
  title: "Primitives v1.0/Feedback & Status/Priority Icon",
  component: PriorityIcon,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    priority: {
      control: "select",
      options: [...PRIORITY_VALUES_HIGHEST_FIRST],
    },
    size: {
      control: "number",
    },
  },
  parameters: {
    layout: "centered",
  },
} satisfies Meta<typeof PriorityIcon>;

export default meta;

type Story = StoryObj<typeof meta>;

function getBarOpacities(canvasElement: HTMLElement): string[] {
  return Array.from(canvasElement.querySelectorAll('rect[width="3"]')).map(
    (rect) => rect.getAttribute("opacity") ?? ""
  );
}

export const Default: Story = {
  args: {
    priority: "LOW",
  },
  play: async ({ canvasElement }) => {
    await expect(getBarOpacities(canvasElement)).toEqual(["1", "0.3", "0.3"]);
  },
};

export const Low: Story = {
  args: {
    priority: "LOW",
  },
  play: async ({ canvasElement }) => {
    await expect(getBarOpacities(canvasElement)).toEqual(["1", "0.3", "0.3"]);
  },
};

export const Medium: Story = {
  args: {
    priority: "MEDIUM",
  },
  play: async ({ canvasElement }) => {
    await expect(getBarOpacities(canvasElement)).toEqual(["1", "1", "0.3"]);
  },
};

export const High: Story = {
  args: {
    priority: "HIGH",
  },
  play: async ({ canvasElement }) => {
    await expect(getBarOpacities(canvasElement)).toEqual(["1", "1", "1"]);
  },
};

export const Urgent: Story = {
  args: {
    priority: "URGENT",
  },
  play: async ({ canvasElement }) => {
    await expect(getBarOpacities(canvasElement)).toEqual([]);
    await expect(
      canvasElement.querySelector('rect[width="14"]')
    ).not.toBeNull();
  },
};

export const AllPriorities: Story = {
  tags: ["!manifest"],
  args: {
    priority: "LOW",
  },
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
      {PRIORITY_VALUES_HIGHEST_FIRST.map((level) => (
        <div
          key={level}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
          }}
        >
          <PriorityIcon priority={level} />
          <span style={{ fontSize: 11 }}>{priorityLabel(level)}</span>
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll("svg").length).toBe(
      PRIORITY_VALUES_HIGHEST_FIRST.length
    );
    await expect(
      canvasElement.querySelectorAll('rect[width="14"]').length
    ).toBe(1);
  },
  parameters: { controls: { disable: true } },
};

export const CustomSize: Story = {
  args: {
    priority: "HIGH",
    size: 24,
  },
  play: async ({ canvasElement }) => {
    const svg = canvasElement.querySelector("svg");
    await expect(svg?.getAttribute("width")).toBe("24");
    await expect(svg?.getAttribute("height")).toBe("24");
  },
};

export const NarrowContainer: Story = {
  args: {
    priority: "HIGH",
  },
  render: (args) => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        width: 24,
        border: "1px dashed var(--border)",
        padding: 4,
      }}
    >
      <PriorityIcon {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const svg = canvasElement.querySelector("svg");
    await expect(svg?.getAttribute("width")).toBe("16");
    await expect(svg?.getAttribute("height")).toBe("16");
  },
};

export const AccessibilityContract: Story = {
  args: {
    priority: "HIGH",
  },
  render: () => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <PriorityIcon priority="HIGH" />
        <span style={{ fontSize: 11 }}>
          Bare icon — no aria-hidden, no adjacent text (avoid this)
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <PriorityIcon aria-hidden priority="HIGH" />
        <span>{priorityLabel("HIGH")}</span>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const [bareIcon, pairedIcon] = canvasElement.querySelectorAll("svg");
    await expect(bareIcon.getAttribute("aria-hidden")).toBeNull();
    await expect(pairedIcon.getAttribute("aria-hidden")).toBe("true");
    await expect(
      within(canvasElement).getByText(priorityLabel("HIGH"))
    ).toBeVisible();
  },
  parameters: { controls: { disable: true } },
};
