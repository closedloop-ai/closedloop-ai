import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { Loader2, Mail } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { expect, userEvent, within } from "storybook/test";

type ButtonSize = NonNullable<ComponentProps<typeof Button>["size"]>;

const SIZE_IS_ICON_ONLY: Record<ButtonSize, boolean> = {
  default: false,
  sm: false,
  lg: false,
  icon: true,
  "icon-sm": true,
};

const DEFAULT_LABEL = "Button";

function childForSize(
  size: ComponentProps<typeof Button>["size"],
  children: ReactNode
) {
  if (size && SIZE_IS_ICON_ONLY[size] && children === DEFAULT_LABEL) {
    return <Mail />;
  }

  return children;
}

const meta = {
  title: "Primitives v1.0/Actions/Button",
  component: Button,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    children: {
      control: "text",
      description:
        "What the button says. On an icon size the default label becomes an icon instead. A label you type is used as it is.",
    },
    variant: {
      options: [
        "default",
        "destructive",
        "outline",
        "secondary",
        "ghost",
        "link",
        "linkForeground",
      ],
      control: { type: "radio" },
    },
    size: {
      options: ["default", "sm", "lg", "icon", "icon-sm"],
      control: { type: "radio" },
      description:
        "Height, plus a matching width on the two icon sizes. Those are square and hold one icon, with no room for a label, so picking one swaps the label for an icon.",
    },
  },
  parameters: {
    layout: "centered",
  },
  render: ({ children, ...args }) => (
    <Button {...args}>{childForSize(args.size, children)}</Button>
  ),
  args: {
    variant: "default",
    size: "default",
    children: DEFAULT_LABEL,
  },
} satisfies Meta<typeof Button>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: ({ children, ...args }) => (
    <Button {...args}>{childForSize(args.size, children)}</Button>
  ),
};

export const Outline: Story = {
  args: {
    variant: "outline",
  },
};

export const Ghost: Story = {
  args: {
    variant: "ghost",
  },
};

export const Secondary: Story = {
  args: {
    variant: "secondary",
  },
};

export const Destructive: Story = {
  args: {
    variant: "destructive",
  },
};

export const Link: Story = {
  args: {
    variant: "link",
  },
};

export const LinkForeground: Story = {
  args: {
    variant: "linkForeground",
  },
};

export const AllVariants: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Button>Default</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="destructive">Destructive</Button>
      <Button variant="link">Link</Button>
      <Button variant="linkForeground">LinkForeground</Button>
    </div>
  ),
};

export const Focus: Story = {
  args: {
    children: "Focused Button",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvasElement.tabIndex = -1;
    canvasElement.focus();
    await userEvent.tab();
    await expect(canvas.getByRole("button")).toHaveFocus();
  },
};

export const AsChild: Story = {
  render: (args) => (
    <Button {...args} asChild>
      <a href="/settings">Navigate as a button</a>
    </Button>
  ),
};

export const Loading: Story = {
  render: (args) => (
    <Button {...args}>
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      Button
    </Button>
  ),
  args: {
    ...Outline.args,
    disabled: true,
  },
};

export const WithIcon: Story = {
  render: (args) => (
    <Button {...args}>
      <Mail /> Login with Email Button
    </Button>
  ),
  args: {
    ...Secondary.args,
  },
};

export const Small: Story = {
  args: {
    size: "sm",
  },
};

export const Large: Story = {
  args: {
    size: "lg",
  },
};

export const Icon: Story = {
  args: {
    ...Secondary.args,
    size: "icon",
    children: <Mail />,
  },
};

export const IconSm: Story = {
  args: {
    ...Secondary.args,
    size: "icon-sm",
    children: <Mail />,
  },
};

export const Disabled: Story = {
  render: ({ children, ...args }) => (
    <Button {...args}>{childForSize(args.size, children)}</Button>
  ),
  args: {
    disabled: true,
  },
};
