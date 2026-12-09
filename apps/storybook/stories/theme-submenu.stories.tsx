import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { ThemeSubmenu } from "@repo/design-system/components/ui/theme-submenu";
import type { Meta, StoryObj } from "@storybook/react";
import { SunMoonIcon } from "lucide-react";

const meta = {
  title: "Composites v1.0/Navigation/Theme Submenu",
  component: ThemeSubmenu,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
    themeInteractive: true,
  },
  render: (args) => (
    <DropdownMenu>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        <DropdownMenuLabel>Account</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <ThemeSubmenu {...args} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
} satisfies Meta<typeof ThemeSubmenu>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const FixedTriggerIcon: Story = {
  args: {
    icon: <SunMoonIcon className="size-4" />,
  },
};

export const TextOnlyTrigger: Story = {
  args: {
    contentClassName: "rounded-xl p-1.5 shadow-xl",
    icon: null,
    itemClassName: "py-2.5",
  },
};
