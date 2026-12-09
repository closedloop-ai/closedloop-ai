import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import type { ReactNode } from "react";
import { DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-labs-detail";
import { DataSyncTab } from "./data-sync-tab";

const meta = {
  title: "Composites v1.0/Desktop Shell/Data Sync Tab",
  tags: ["deprecated"],
  component: DataSyncTab,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const FlagOffDefault = {
  render: () => renderDataSyncStage(DataSyncLevel.Metadata, false),
};

export const FlagOn = {
  render: () => renderDataSyncStage(DataSyncLevel.Metadata, true),
};

export const OrphanPrevention = {
  render: () => renderDataSyncStage(DataSyncLevel.Redacted, false),
};

function renderDataSyncStage(
  persistedLevel: DataSyncLevel,
  showRedacted: boolean
): ReactNode {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDataSyncLevel: () => Promise.resolve({ level: persistedLevel }),
      setDataSyncLevel: (level: DataSyncLevel) => Promise.resolve({ level }),
    },
  });
  const adapter = {
    useFeatureFlagEnabled: (key: string) =>
      key === DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY && showRedacted,
  };
  return (
    <FeatureFlagAdapterProvider adapter={adapter}>
      <div className="mx-auto max-w-3xl p-6">
        <DataSyncTab />
      </div>
    </FeatureFlagAdapterProvider>
  );
}
