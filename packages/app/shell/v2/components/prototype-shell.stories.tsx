import type { Meta, StoryObj } from "@storybook/react";
import { PrototypeShell } from "./prototype-shell";

const meta = {
  title: "Composites v1.0/App Shell/Prototype Shell",
  component: PrototypeShell,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    activePath: "/sessions",
    breadcrumbs: [{ label: "Sessions" }, { isCurrent: true, label: "Detail" }],
    children: <div className="text-muted-foreground text-sm">Content</div>,
  },
} satisfies Meta<typeof PrototypeShell>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const SingleCurrentCrumb: Story = {
  args: { breadcrumbs: [{ isCurrent: true, label: "Dashboard" }] },
};

export const NoCurrentCrumb: Story = {
  args: {
    breadcrumbs: [{ label: "Insights" }, { label: "Team Spend" }],
  },
};

export const WithActions: Story = {
  args: {
    actions: <span className="text-muted-foreground text-xs">Actions</span>,
  },
};

export const NoMatchingActivePath: Story = {
  args: { activePath: "/not-a-destination" },
};
