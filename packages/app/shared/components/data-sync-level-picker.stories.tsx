import {
  DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import {
  SYNC_CONSENT_LEVELS,
  type SyncConsentLevel,
} from "../../onboarding/components/sync-consent";
import { SYNC_LEVEL_GROUP_LABEL } from "../lib/data-sync-copy";
import { DataSyncLevelPicker } from "./data-sync-level-picker";

const meta: Meta<typeof DataSyncLevelPicker> = {
  component: DataSyncLevelPicker,
  tags: ["deprecated", "autodocs"],
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-md py-8">
        <Story />
      </div>
    ),
  ],
  title: "Composites v1.0/App Shell/Data Sync Level Picker",
};

export default meta;

type Story = StoryObj<typeof DataSyncLevelPicker>;

function InteractivePicker({
  initial,
  levels = SYNC_CONSENT_LEVELS,
}: {
  initial: SyncConsentLevel;
  levels?: readonly SyncConsentLevel[];
}) {
  const [selected, setSelected] = useState<SyncConsentLevel>(initial);
  return (
    <DataSyncLevelPicker
      label={SYNC_LEVEL_GROUP_LABEL}
      levels={levels}
      onSelect={setSelected}
      selected={selected}
    />
  );
}

export const RecommendedSelection: Story = {
  render: () => <InteractivePicker initial={RECOMMENDED_DATA_SYNC_LEVEL} />,
};

export const OffSelected: Story = {
  render: () => <InteractivePicker initial={DataSyncLevel.Off} />,
};

export const SettingsSubsetWithRedacted: Story = {
  render: () => (
    <DataSyncLevelPicker
      label="Data & Sync level"
      levels={[
        DataSyncLevel.Off,
        DataSyncLevel.Metadata,
        DataSyncLevel.Redacted,
        DataSyncLevel.Full,
      ]}
      onSelect={() => {}}
      selected={DataSyncLevel.Redacted}
    />
  ),
};
