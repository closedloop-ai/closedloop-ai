"use client";

import {
  SETTINGS_PANEL_HOST_LABEL,
  SETTINGS_PANEL_LABEL,
  type SettingsPanelHost,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import {
  Button,
  buttonVariants,
} from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link } from "@repo/navigation/link";
import {
  LinkIcon,
  LockIcon,
  MonitorOffIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { SettingsPanelResolution } from "../lib/settings-panel-resolution";
import { SettingsPanelLoading } from "./settings-panel-boundary";

type SettingsPanelRecovery = {
  href: string;
  label: string;
};

type SettingsPanelStatusViewProps = {
  resolution: SettingsPanelResolution;
  host: SettingsPanelHost;
  recovery: SettingsPanelRecovery | null;
  onRetryCapabilities?: () => void;
};

const MAX_ECHOED_PANEL_CHARS = 40;

function echoRequestedPanel(requestedPanel: string): string {
  return requestedPanel.length <= MAX_ECHOED_PANEL_CHARS
    ? requestedPanel
    : `${requestedPanel.slice(0, MAX_ECHOED_PANEL_CHARS)}…`;
}

function resolvedPanelName(resolution: SettingsPanelResolution): string {
  if (resolution.evaluatedPanelId !== null) {
    return SETTINGS_PANEL_LABEL[resolution.evaluatedPanelId];
  }
  return resolution.requestedPanel ?? "That panel";
}

function RecoveryAction({
  recovery,
}: Readonly<{ recovery: SettingsPanelRecovery | null }>): ReactNode {
  if (recovery === null) {
    return null;
  }
  return (
    <Link
      className={buttonVariants({ variant: "outline" })}
      href={recovery.href}
    >
      Open {recovery.label}
    </Link>
  );
}

export function SettingsPanelStatusView(
  props: Readonly<SettingsPanelStatusViewProps>
) {
  return SETTINGS_PANEL_STATUS_SCREEN[props.resolution.status](props);
}

const SETTINGS_PANEL_STATUS_SCREEN: Record<
  SettingsPanelResolutionStatus,
  (props: Readonly<SettingsPanelStatusViewProps>) => ReactNode
> = {
  [SettingsPanelResolutionStatus.Ready]: () => null,

  [SettingsPanelResolutionStatus.Pending]: () => <SettingsPanelLoading />,

  [SettingsPanelResolutionStatus.Unknown]: ({ resolution, recovery }) => (
    <div data-settings-panel-state="unknown">
      <EmptyState
        action={<RecoveryAction recovery={recovery} />}
        description={`“${echoRequestedPanel(resolution.requestedPanel ?? "")}” is not a settings panel. The link may be out of date.`}
        icon={LinkIcon}
        title="That settings link doesn't point anywhere"
        titleAs="h2"
      />
    </div>
  ),

  [SettingsPanelResolutionStatus.Unavailable]: ({
    resolution,
    host,
    recovery,
  }) => (
    <div data-settings-panel-state="unavailable">
      <EmptyState
        action={<RecoveryAction recovery={recovery} />}
        description={`${resolvedPanelName(resolution)} isn't part of ${SETTINGS_PANEL_HOST_LABEL[host]}.`}
        icon={MonitorOffIcon}
        title={`${resolvedPanelName(resolution)} isn't available here`}
        titleAs="h2"
      />
    </div>
  ),

  [SettingsPanelResolutionStatus.Forbidden]: ({ resolution, recovery }) => (
    <div data-settings-panel-state="forbidden">
      <EmptyState
        action={<RecoveryAction recovery={recovery} />}
        description="Ask an organization admin if you need access to it."
        icon={LockIcon}
        title={`You don't have access to ${resolvedPanelName(resolution)}`}
        titleAs="h2"
      />
    </div>
  ),

  [SettingsPanelResolutionStatus.CapabilityError]: ({
    resolution,
    recovery,
    onRetryCapabilities,
  }) => (
    <div data-settings-panel-state="capability-error" role="alert">
      <EmptyState
        action={
          onRetryCapabilities ? (
            <Button
              onClick={onRetryCapabilities}
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          ) : (
            <RecoveryAction recovery={recovery} />
          )
        }
        description="This isn't a refusal. The permission check itself failed, so we can't say either way."
        icon={TriangleAlertIcon}
        title={`We couldn't check your access to ${resolvedPanelName(resolution)}`}
        titleAs="h2"
      />
    </div>
  ),
};
