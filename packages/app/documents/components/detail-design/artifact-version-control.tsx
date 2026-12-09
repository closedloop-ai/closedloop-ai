"use client";

import { VersionActionsToolbar } from "@repo/app/documents/components/version-actions-toolbar";
import { VersionSelector } from "@repo/app/documents/components/version-selector";
import { Button } from "@repo/design-system/components/ui/button";

export function ArtifactVersionControl({
  currentVersion,
  isRestoring = false,
  latestVersion,
  onRestore,
  onVersionChange,
}: Readonly<{
  currentVersion: number;
  isRestoring?: boolean;
  latestVersion: number;
  onRestore: () => void;
  onVersionChange: (version: number) => void;
}>) {
  const older = currentVersion < latestVersion;
  return (
    <div className="flex items-center gap-2">
      {older ? (
        <span className="text-muted-foreground text-xs">
          {ARTIFACT_VERSION_READ_ONLY_NOTE}
        </span>
      ) : null}
      <VersionSelector
        currentVersion={currentVersion}
        latestVersion={latestVersion}
        onVersionChange={onVersionChange}
      />
      {older ? (
        <>
          <Button
            onClick={() => onVersionChange(latestVersion)}
            size="sm"
            variant="ghost"
          >
            {ARTIFACT_VERSION_BACK_TO_LATEST}
          </Button>
          <VersionActionsToolbar
            canRestoreVersion
            canSaveVersion={false}
            isRestoring={isRestoring}
            onRestoreVersion={onRestore}
            onSaveVersion={() => undefined}
          />
        </>
      ) : null}
    </div>
  );
}

export const ARTIFACT_VERSION_READ_ONLY_NOTE = "Read-only";
export const ARTIFACT_VERSION_BACK_TO_LATEST = "Back to latest";

export function remoteVersionPublishedMessage(version: number): string {
  return `A new version was published (v${version}).`;
}
