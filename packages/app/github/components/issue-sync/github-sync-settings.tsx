"use client";

import { IntegrationConnectionCard } from "@repo/app/settings/v2/components/integration-connection-card";
import { Button } from "@repo/design-system/components/ui/button";
import { Label } from "@repo/design-system/components/ui/label";
import { Switch } from "@repo/design-system/components/ui/switch";
import type { ReactNode } from "react";
import { useId } from "react";

export function GitHubSyncSettings({
  enabled,
  canManage,
  isSaving = false,
  isLoading = false,
  statusTitle,
  statusDescription,
  banner,
  repositories,
  onEnabledChange,
  onRetry,
  onReviewPermissions,
  permissionMessage,
  readOnlyMessage,
  projectConfiguration,
}: GitHubSyncSettingsProps) {
  const enabledId = useId();
  const descriptionId = useId();
  return (
    <IntegrationConnectionCard
      banner={banner}
      description="Mirror GitHub issues and Projects in both directions."
      isLoading={isLoading}
      statusDescription={statusDescription}
      statusTitle={statusTitle}
      title="GitHub issue sync"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Label htmlFor={enabledId}>Enable issue sync</Label>
          <p className="text-muted-foreground text-sm" id={descriptionId}>
            Shared issue edits and comments publish to GitHub.
          </p>
        </div>
        <Switch
          aria-busy={isSaving}
          aria-describedby={descriptionId}
          checked={enabled}
          disabled={!canManage || isSaving}
          id={enabledId}
          onCheckedChange={onEnabledChange}
        />
      </div>
      <div className="space-y-1 text-sm">
        <p>GitHub Projects mirror automatically.</p>
        <p className="text-muted-foreground">
          Issues without a GitHub Project remain projectless.
        </p>
      </div>
      {projectConfiguration}
      {readOnlyMessage ? (
        <p className="text-muted-foreground text-sm">{readOnlyMessage}</p>
      ) : null}
      {permissionMessage ? (
        <div className="space-y-2">
          <p className="text-sm">{permissionMessage}</p>
          {onReviewPermissions ? (
            <Button onClick={onReviewPermissions} size="sm" variant="outline">
              Review permissions
            </Button>
          ) : null}
        </div>
      ) : null}
      {repositories.length > 0 ? (
        <ul aria-label="Connected repositories" className="space-y-3">
          {repositories.map((repository) => (
            <li className="min-w-0 space-y-1" key={repository.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="break-all text-sm">{repository.name}</span>
                <span className="text-muted-foreground text-xs">
                  {repository.status}
                </span>
              </div>
              {repository.description ? (
                <div className="text-muted-foreground text-sm">
                  {repository.description}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {onRetry ? (
        <Button
          disabled={!canManage || isSaving}
          onClick={onRetry}
          size="sm"
          variant="outline"
        >
          Retry sync
        </Button>
      ) : null}
    </IntegrationConnectionCard>
  );
}

export type GitHubSyncRepositoryView = {
  id: string;
  name: string;
  status: ReactNode;
  description?: ReactNode;
};

export type GitHubSyncSettingsProps = {
  enabled: boolean;
  canManage: boolean;
  isSaving?: boolean;
  isLoading?: boolean;
  statusTitle: ReactNode;
  statusDescription?: ReactNode;
  banner?: ReactNode;
  repositories: readonly GitHubSyncRepositoryView[];
  onEnabledChange: (enabled: boolean) => void;
  onRetry?: () => void;
  onReviewPermissions?: () => void;
  permissionMessage?: ReactNode;
  readOnlyMessage?: ReactNode;
  projectConfiguration?: ReactNode;
};
