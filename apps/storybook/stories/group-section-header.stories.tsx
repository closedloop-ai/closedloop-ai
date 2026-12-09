import { GroupSectionHeader } from "@repo/design-system/components/ui/group-section-header";
import { remountKey } from "@repo/design-system/storybook/remount-key";
import type { Meta, StoryObj } from "@storybook/react";
import { AlertCircleIcon, Clock3Icon, UserIcon } from "lucide-react";
import { useState } from "react";

function GroupSectionHeaderDemo({
  label,
  count,
  isContinued,
  defaultOpen,
  tone,
}: {
  label: string;
  count?: number;
  isContinued?: boolean;
  defaultOpen: boolean;
  tone: "status" | "priority" | "assignee";
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  let icon = <UserIcon className="h-4 w-4 text-muted-foreground" />;

  if (tone === "status") {
    icon = <AlertCircleIcon className="h-4 w-4 text-muted-foreground" />;
  } else if (tone === "priority") {
    icon = <Clock3Icon className="h-4 w-4 text-muted-foreground" />;
  }

  return (
    <div className="w-[420px] rounded-md border">
      <GroupSectionHeader
        count={count}
        icon={icon}
        isContinued={isContinued}
        isOpen={isOpen}
        label={label}
        onToggle={() => setIsOpen((current) => !current)}
      />
    </div>
  );
}

const meta = {
  title: "Primitives v1.0/Data Display/Group Section Header",
  component: GroupSectionHeaderDemo,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
  args: {
    label: "In Review",
    count: 7,
    isContinued: false,
    defaultOpen: true,
    tone: "status",
  },
  argTypes: {
    tone: {
      control: { type: "inline-radio" },
      options: ["status", "priority", "assignee"],
    },
  },
  render: (args) => (
    <GroupSectionHeaderDemo key={remountKey(args.defaultOpen)} {...args} />
  ),
} satisfies Meta<typeof GroupSectionHeaderDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const AssigneeSection: Story = {
  args: {
    label: "Assigned to Alex",
    tone: "assignee",
  },
};

export const Closed: Story = {
  args: {
    defaultOpen: false,
    label: "Medium Priority",
    tone: "priority",
  },
};

export const NoCount: Story = {
  args: {
    count: undefined,
    label: "Active",
  },
};

export const Continued: Story = {
  args: {
    isContinued: true,
  },
};

export const ContinuedWithoutCount: Story = {
  args: {
    count: undefined,
    isContinued: true,
  },
};
