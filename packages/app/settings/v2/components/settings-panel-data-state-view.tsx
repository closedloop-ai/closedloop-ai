"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { capitalize } from "@repo/design-system/lib/utils";
import {
  LockIcon,
  type LucideIcon,
  TriangleAlertIcon,
  WifiOffIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { SettingsPanelDataState } from "../lib/settings-panel-data-state";

export type SettingsPanelEmptyCopy = {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
};

type SettingsPanelDataStateViewProps = {
  state: SettingsPanelDataState;
  subject: string;
  empty?: SettingsPanelEmptyCopy;
  onRetry?: () => void;
};

export function SettingsPanelDataStateView({
  state,
  subject,
  empty,
  onRetry,
}: Readonly<SettingsPanelDataStateViewProps>) {
  return SETTINGS_PANEL_DATA_STATE_SCREEN[state]({
    empty,
    onRetry,
    state,
    subject,
  });
}

function RetryAction({
  onRetry,
}: Readonly<{ onRetry?: () => void }>): ReactNode {
  if (onRetry === undefined) {
    return null;
  }
  return (
    <Button onClick={onRetry} type="button" variant="outline">
      Try again
    </Button>
  );
}

const SETTINGS_PANEL_DATA_STATE_SCREEN: Record<
  SettingsPanelDataState,
  (props: Readonly<SettingsPanelDataStateViewProps>) => ReactNode
> = {
  [SettingsPanelDataState.Ready]: () => null,

  [SettingsPanelDataState.Loading]: ({ subject }) => (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-3"
      data-settings-panel-data-state="loading"
      role="status"
    >
      <span className="sr-only">Loading {subject}</span>
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-2/3" />
    </div>
  ),

  [SettingsPanelDataState.Empty]: ({ empty }) =>
    empty === undefined ? null : (
      <div data-settings-panel-data-state="empty">
        <EmptyState
          action={empty.action}
          description={empty.description}
          icon={empty.icon}
          size="compact"
          title={empty.title}
        />
      </div>
    ),

  [SettingsPanelDataState.Forbidden]: ({ subject }) => (
    <div data-settings-panel-data-state="forbidden">
      <EmptyState
        description="Your organization role doesn't cover this."
        icon={LockIcon}
        size="compact"
        title={`You don't have access to ${subject}`}
      />
    </div>
  ),

  [SettingsPanelDataState.Unavailable]: ({ subject, onRetry }) => (
    <div data-settings-panel-data-state="unavailable" role="alert">
      <EmptyState
        action={<RetryAction onRetry={onRetry} />}
        description="This isn't a refusal. The service didn't answer, so nothing about your access was decided."
        icon={WifiOffIcon}
        size="compact"
        title={`${capitalize(subject)} aren't available right now`}
      />
    </div>
  ),

  [SettingsPanelDataState.Failed]: ({ subject, onRetry }) => (
    <div data-settings-panel-data-state="failed" role="alert">
      <EmptyState
        action={<RetryAction onRetry={onRetry} />}
        description="Nothing was changed. The request didn't complete."
        icon={TriangleAlertIcon}
        size="compact"
        title={`We couldn't load ${subject}`}
      />
    </div>
  ),
};
