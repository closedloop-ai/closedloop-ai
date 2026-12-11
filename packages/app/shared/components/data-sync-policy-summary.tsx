"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { findDataSyncLevelCopy } from "../lib/data-sync-copy";

export type DataSyncPolicySummaryDirectoryScope = {
  label: string;
  count: number;
};

export type DataSyncPolicySummaryAppliesTo = {
  label: string;
  machineName?: string;
  orgName?: string;
};

export type DataSyncPolicySummaryProps = {
  level: DataSyncLevel | null;
  directoryScope?: DataSyncPolicySummaryDirectoryScope;
  appliesTo?: DataSyncPolicySummaryAppliesTo;
};

export function DataSyncPolicySummary({
  level,
  directoryScope,
  appliesTo,
}: DataSyncPolicySummaryProps) {
  const levelRow = <LevelRow level={level} />;
  const machineName = appliesTo?.machineName?.trim() || undefined;
  const orgName = appliesTo?.orgName?.trim() || undefined;
  const showAppliesTo = Boolean(appliesTo && (machineName || orgName));
  const showDirectoryScope = Boolean(
    directoryScope && isDirectoryCount(directoryScope.count)
  );

  if (level === null || !(showDirectoryScope || showAppliesTo)) {
    return levelRow;
  }

  return (
    <div className="flex flex-col gap-1" data-testid="data-sync-policy-summary">
      {levelRow}
      {showDirectoryScope && directoryScope ? (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{directoryScope.label}</span>
          <span className="tabular-nums">{directoryScope.count}</span>
        </div>
      ) : null}
      {showAppliesTo ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{appliesTo?.label}</span>
          {machineName ? <span>{machineName}</span> : null}
          {machineName && orgName ? (
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
          ) : null}
          {orgName ? <span>{orgName}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function isDirectoryCount(count: number): boolean {
  return Number.isSafeInteger(count) && count >= 0;
}

function LevelRow({ level }: { level: DataSyncLevel | null }) {
  if (level === null) {
    return (
      <p className="text-muted-foreground text-sm">
        This device has not saved a sync choice yet. Choose a level below, then
        save it for this workspace.
      </p>
    );
  }
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Current level</span>
      <span>{findDataSyncLevelCopy(level).badgeLabel}</span>
    </div>
  );
}
