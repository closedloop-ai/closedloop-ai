"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SettingsLocalDeviceStatus,
  type SettingsLocalSyncPolicyProjection,
} from "@repo/api/src/types/settings-host-capabilities";
import { SHOW_REDACTED_SYNC_LEVEL_FLAG_KEY } from "@repo/api/src/types/show-redacted-sync-level-flag";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useEffect, useRef, useState } from "react";
import { DataSyncPolicyChoice } from "../../../../shared/components/data-sync-policy-choice";
import { useFeatureFlagEnabledOptional } from "../../../../shared/feature-flags/use-feature-flag-enabled";
import {
  offeredDataSyncLevelsWithoutRedaction,
  offeredDataSyncLevelsWithRedaction,
} from "../../../../shared/lib/data-sync-level-options";
import { useLocalSyncPolicy } from "../../../../shared/settings-host/use-local-sync-policy";
import { SettingsWriteOutcomeAlert } from "../../components/settings-write-outcome-alert";
import { SettingsPanelDataState } from "../../lib/settings-panel-data-state";
import { DevicePanelGroup } from "./device-panel-group";

export function ThisDeviceSyncSection({
  focusSyncPolicy = false,
}: Readonly<{ focusSyncPolicy?: boolean }> = {}) {
  const policy = useLocalSyncPolicy();
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLElement | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<DataSyncLevel | null>(
    null
  );
  const showRedacted = useFeatureFlagEnabledOptional(
    SHOW_REDACTED_SYNC_LEVEL_FLAG_KEY
  );

  const readyProjection =
    policy.state.status === "settled" &&
    policy.state.projection.status === SettingsLocalDeviceStatus.Ready
      ? policy.state.projection
      : null;
  const currentLevel = readyProjection?.recorded ? readyProjection.level : null;
  const levels = showRedacted
    ? offeredDataSyncLevelsWithRedaction()
    : offeredDataSyncLevelsWithoutRedaction(currentLevel);
  const focusSyncPolicyState =
    policy.state.status === "settled"
      ? policy.state.projection.status
      : policy.state.status;

  useEffect(() => {
    setSelectedLevel(policy.state.status === "pending" ? null : currentLevel);
  }, [currentLevel, policy.state.status]);

  useEffect(() => {
    if (!focusSyncPolicy || focusSyncPolicyState === "pending") {
      return;
    }
    groupRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
    sectionRef.current?.focus({ preventScroll: true });
  }, [focusSyncPolicy, focusSyncPolicyState]);

  if (!policy.supported) {
    return null;
  }

  return (
    <DevicePanelGroup
      description="How much of this machine's data goes to the Closedloop cloud."
      ref={groupRef}
      title="This device's sync level"
    >
      <div
        className="flex flex-col gap-3 outline-none"
        data-this-device-sync-policy=""
        data-this-device-sync-recorded={
          readyProjection ? String(readyProjection.recorded) : undefined
        }
        ref={sectionRef}
        tabIndex={focusSyncPolicy ? -1 : undefined}
      >
        <LocalSyncPolicyBody
          currentLevel={currentLevel}
          isWriting={policy.isWriting}
          levels={levels}
          onSave={policy.write}
          onSelect={setSelectedLevel}
          selectedLevel={selectedLevel}
          state={policy.state}
        />
        <LocalSyncWriteOutcome outcome={policy.writeOutcome} />
      </div>
    </DevicePanelGroup>
  );
}

function LocalSyncPolicyBody({
  state,
  currentLevel,
  levels,
  isWriting,
  onSave,
  onSelect,
  selectedLevel,
}: Readonly<{
  state: ReturnType<typeof useLocalSyncPolicy>["state"];
  currentLevel: DataSyncLevel | null;
  levels: readonly DataSyncLevel[];
  isWriting: boolean;
  onSave: (level: DataSyncLevel) => void;
  onSelect: (level: DataSyncLevel) => void;
  selectedLevel: DataSyncLevel | null;
}>) {
  if (state.status === "pending") {
    return (
      <div aria-busy="true" className="flex flex-col gap-2" role="status">
        <span className="sr-only">Loading this device's sync level</span>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (state.projection.status === SettingsLocalDeviceStatus.Ready) {
    return (
      <DataSyncPolicyChoice
        currentLevel={currentLevel}
        isWriting={isWriting}
        levels={levels}
        onSave={onSave}
        onSelect={onSelect}
        selectedLevel={selectedLevel}
      />
    );
  }
  if (state.projection.status === SettingsLocalDeviceStatus.Unavailable) {
    return (
      <p
        className="text-muted-foreground text-sm"
        data-this-device-sync-state={state.projection.status}
      >
        This app can't change the sync level from here. Update the desktop app,
        or use Settings → Data &amp; Sync.
      </p>
    );
  }
  return (
    <div data-this-device-sync-state={state.projection.status}>
      <SettingsWriteOutcomeAlert state={SettingsPanelDataState.Failed} />
    </div>
  );
}

function LocalSyncWriteOutcome({
  outcome,
}: Readonly<{ outcome: SettingsLocalSyncPolicyProjection | null }>) {
  if (outcome === null || outcome.status === SettingsLocalDeviceStatus.Ready) {
    return null;
  }
  return (
    <div data-this-device-sync-write={outcome.status}>
      <SettingsWriteOutcomeAlert
        state={
          outcome.status === SettingsLocalDeviceStatus.Unavailable
            ? SettingsPanelDataState.Unavailable
            : SettingsPanelDataState.Failed
        }
      />
    </div>
  );
}
