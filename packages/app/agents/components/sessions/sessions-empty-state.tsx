"use client";

import {
  deriveListEmptyReason,
  ListEmptyReason,
  type ListEmptyStateSignals,
} from "@repo/api/src/list-empty-state";
import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { ListReadErrorAlert } from "@repo/app/shared/components/list-read-error-alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Clock3Icon, MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";

export type SessionsEmptyStateProps = {
  signals: ListEmptyStateSignals;
  onClearFilters?: () => void;
  onShowAllTime?: () => void;
  onRetry?: () => void;
  errorRecoveryAction?: ReactNode;
  isSyncing?: boolean;
  hasConnectedAgent?: boolean;
  onboardingAction?: ReactNode;
  className?: string;
};

function FilteredEmpty({
  onClearFilters,
  onShowAllTime,
}: {
  onClearFilters?: () => void;
  onShowAllTime?: () => void;
}): ReactNode {
  if (onShowAllTime) {
    return (
      <EmptyState
        action={
          <Button onClick={onShowAllTime} type="button" variant="outline">
            {MY_TASKS_RECENCY_SHOW_ALL_LABEL}
          </Button>
        }
        description={SESSIONS_DATE_RANGE_EMPTY_DESCRIPTION}
        icon={Clock3Icon}
        size="compact"
        title={SESSIONS_FILTERED_EMPTY_TITLE}
      />
    );
  }
  return (
    <EmptyState
      action={
        onClearFilters ? (
          <Button onClick={onClearFilters} type="button" variant="outline">
            {SESSIONS_CLEAR_FILTERS_LABEL}
          </Button>
        ) : undefined
      }
      description="No sessions match the current filters. Try clearing or widening a filter."
      icon={Clock3Icon}
      size="compact"
      title={SESSIONS_FILTERED_EMPTY_TITLE}
    />
  );
}

export function ErroredEmpty({
  onRetry,
  errorRecoveryAction,
}: {
  onRetry?: () => void;
  errorRecoveryAction?: ReactNode;
}): ReactNode {
  return (
    <ListReadErrorAlert
      action={
        errorRecoveryAction ??
        (onRetry ? (
          <Button onClick={onRetry} size="sm" type="button" variant="outline">
            {SESSIONS_RETRY_LABEL}
          </Button>
        ) : null)
      }
      description="Something went wrong loading your sessions."
      title="Couldn't load sessions"
    />
  );
}

function SyncingEmpty(): ReactNode {
  return (
    <EmptyState
      description="We're still pulling in sessions from this machine. They'll show up here as soon as they're ready."
      icon={Clock3Icon}
      size="compact"
      title="Getting your sessions ready"
    />
  );
}

function GenuinelyEmpty({
  hasConnectedAgent,
  onboardingAction,
}: {
  hasConnectedAgent?: boolean;
  onboardingAction?: ReactNode;
}): ReactNode {
  if (hasConnectedAgent === false) {
    return (
      <EmptyState
        action={onboardingAction}
        description="Connect a compute target with desktop agent-session sync enabled to start syncing sessions."
        icon={MonitorIcon}
        size="compact"
        title="No sessions synced yet"
      />
    );
  }

  return (
    <EmptyState
      description="Sessions appear here once your connected compute targets sync their agent history."
      icon={Clock3Icon}
      size="compact"
      title={SESSIONS_GENUINELY_EMPTY_TITLE}
    />
  );
}

export function SessionsEmptyState({
  signals,
  onClearFilters,
  onShowAllTime,
  onRetry,
  errorRecoveryAction,
  hasConnectedAgent,
  onboardingAction,
  isSyncing,
}: SessionsEmptyStateProps): ReactNode {
  const reason = deriveListEmptyReason(signals);

  if (reason === ListEmptyReason.Unavailable) {
    return isSyncing ? (
      <SyncingEmpty />
    ) : (
      <ErroredEmpty
        errorRecoveryAction={errorRecoveryAction}
        onRetry={onRetry}
      />
    );
  }

  if (reason === ListEmptyReason.Filtered) {
    return (
      <FilteredEmpty
        onClearFilters={onClearFilters}
        onShowAllTime={onShowAllTime}
      />
    );
  }

  return (
    <GenuinelyEmpty
      hasConnectedAgent={hasConnectedAgent}
      onboardingAction={onboardingAction}
    />
  );
}

export const SESSIONS_RETRY_LABEL = "Retry";

export const SESSIONS_FILTERED_EMPTY_TITLE = "No matching sessions";

export const SESSIONS_GENUINELY_EMPTY_TITLE = "No sessions yet";

export const SESSIONS_CLEAR_FILTERS_LABEL = "Clear filters";

export const SESSIONS_DATE_RANGE_EMPTY_DESCRIPTION =
  "No sessions were active in the selected date range.";
