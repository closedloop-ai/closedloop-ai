import type { Decorator, Meta, StoryObj } from "@storybook/react";
import {
  BotIcon,
  HammerIcon,
  LayersIcon,
  PlugIcon,
  TerminalIcon,
  WebhookIcon,
  WrenchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { fn } from "storybook/test";
import {
  type AgentsTypeTabOption,
  AgentsTypeTabStrip,
} from "./agents-type-tab-strip";

const STRIP_OPTIONS: readonly AgentsTypeTabOption[] = [
  { value: "all", label: "All", icon: LayersIcon },
  { value: "agent", label: "Agents", icon: BotIcon },
  { value: "command", label: "Commands", icon: TerminalIcon },
  { value: "skill", label: "Skills", icon: HammerIcon },
  { value: "plugin", label: "Plugins", icon: LayersIcon },
  { value: "mcp", label: "MCPs", icon: PlugIcon },
  { value: "tool", label: "Tools", icon: WrenchIcon },
  { value: "hook", label: "Hooks", icon: WebhookIcon },
];

const PHONE_VIEWPORT_PX = 390;

const DESKTOP_VIEWPORT_PX = 1100;

const meta = {
  title: "Composites v1.0/Agents/Workspace/Agents Type Tab Strip",
  tags: ["deprecated"],
  component: AgentsTypeTabStrip,
  parameters: { layout: "fullscreen" },
  args: {
    onValueChange: fn(),
    options: STRIP_OPTIONS,
    overflowMenuEnabled: true,
    value: "all",
  },
} satisfies Meta<typeof AgentsTypeTabStrip>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PhoneWithOverflow: Story = {
  decorators: [rowAtWidth(PHONE_VIEWPORT_PX)],
};

export const PhoneWithoutOverflow: Story = {
  args: { overflowMenuEnabled: false },
  decorators: [rowAtWidth(PHONE_VIEWPORT_PX)],
};

export const PhoneWithOverflowedTabSelected: Story = {
  args: { value: "hook" },
  decorators: [rowAtWidth(PHONE_VIEWPORT_PX)],
};

export const DesktopFullStrip: Story = {
  decorators: [rowAtWidth(DESKTOP_VIEWPORT_PX)],
};

function rowAtWidth(widthPx: number): Decorator {
  return (Story) => (
    <div className="bg-background p-4">
      <StripFrame widthPx={widthPx}>
        <Story />
      </StripFrame>
    </div>
  );
}

function StripFrame({
  children,
  widthPx,
}: Readonly<{ children: ReactNode; widthPx: number }>) {
  return (
    <div
      className="overflow-hidden rounded-md border"
      style={{ width: widthPx }}
    >
      {children}
    </div>
  );
}
