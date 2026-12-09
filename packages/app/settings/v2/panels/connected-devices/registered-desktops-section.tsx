"use client";

import {
  type ComputeTarget,
  isComputeTargetOwnedByViewer,
} from "@repo/api/src/types/compute-target";
import { Badge } from "@repo/design-system/components/ui/badge";
import { LaptopIcon } from "lucide-react";
import { COMPUTE_TARGETS_QUERY_OPTIONS } from "../../../../compute/hooks/compute-target-query-options";
import { useComputeTargets } from "../../../../compute/hooks/use-compute-targets";
import { formatRelativeTime } from "../../../../shared/lib/date-utils";
import type { SettingsLocalDeviceState } from "../../../../shared/settings-host/use-settings-local-device";
import { SettingsPanelDataStateView } from "../../components/settings-panel-data-state-view";
import {
  classifySettingsPanelRead,
  SettingsPanelDataState,
} from "../../lib/settings-panel-data-state";
import { DevicePanelInlineEmptyState } from "./device-panel-group";
import { isLocalComputeTarget } from "./local-device-correlation";

const DESKTOP_SUBJECT = "your registered desktops";

export function RegisteredDesktopsSection({
  localDevice,
}: Readonly<{ localDevice: SettingsLocalDeviceState }>) {
  const targets = useComputeTargets(COMPUTE_TARGETS_QUERY_OPTIONS);
  const owned = targets.data?.filter(isComputeTargetOwnedByViewer);

  const dataState = classifySettingsPanelRead({
    error: targets.error,
    hasData: owned !== undefined,
    isEmpty: (owned?.length ?? 0) === 0,
    isPending: targets.isPending,
  });

  if (dataState === SettingsPanelDataState.Empty) {
    return (
      <DevicePanelInlineEmptyState
        description="Install the Closedloop Desktop client and connect it to see it here."
        icon={LaptopIcon}
        title="No registered desktops"
      />
    );
  }

  if (dataState !== SettingsPanelDataState.Ready || !owned) {
    return (
      <SettingsPanelDataStateView
        onRetry={() => {
          targets.refetch();
        }}
        state={dataState}
        subject={DESKTOP_SUBJECT}
      />
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {owned.map((target) => (
        <RegisteredDesktopRow
          isThisDevice={isLocalComputeTarget(target, localDevice)}
          key={target.id}
          target={target}
        />
      ))}
    </ul>
  );
}

function RegisteredDesktopRow({
  target,
  isThisDevice,
}: Readonly<{ target: ComputeTarget; isThisDevice: boolean }>) {
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
      data-registered-desktop-current={isThisDevice ? "true" : "false"}
      data-registered-desktop-row={target.id}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-medium text-sm">{target.machineName}</p>
          <Badge variant={target.isOnline ? "default" : "secondary"}>
            {target.isOnline ? "online" : "offline"}
          </Badge>
          {isThisDevice ? <Badge variant="secondary">This device</Badge> : null}
        </div>
        <p className="text-muted-foreground text-xs">
          {target.platform} · Last seen {formatRelativeTime(target.lastSeenAt)}
        </p>
      </div>
    </li>
  );
}
