import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { TimezoneMode } from "../lib/date-window-timezone-mode";
import { TimezoneModeFilter } from "./timezone-mode-filter";

const meta: Meta<typeof TimezoneModeFilter> = {
  title: "Composites v1.0/App Shell/Timezone Mode Filter",
  tags: ["deprecated"],
  component: TimezoneModeFilter,
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
  ],
};

export default meta;

type Story = StoryObj<typeof TimezoneModeFilter>;

export const UTCSelected: Story = {
  args: { onChange: () => undefined, value: TimezoneMode.Utc },
};

export const LocalSelected: Story = {
  args: { onChange: () => undefined, value: TimezoneMode.Local },
};

export const Interactive: Story = {
  render: () => {
    const [mode, setMode] = useState<TimezoneMode>(TimezoneMode.Utc);
    return <TimezoneModeFilter onChange={setMode} value={mode} />;
  },
};
