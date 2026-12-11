"use client";

import type { ReactNode } from "react";
import { BranchUnavailableValue } from "./branch-unavailable-value";

export type BranchChangesBarProps = {
  additions: number | null;
  deletions: number | null;
};

export function BranchChangesBar({
  additions,
  deletions,
}: BranchChangesBarProps): ReactNode {
  if (additions == null || deletions == null) {
    return <BranchUnavailableValue />;
  }
  const total = additions + deletions;
  const additionsPct = total > 0 ? (additions / total) * 100 : 0;
  const deletionsPct = total > 0 ? (deletions / total) * 100 : 0;
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex items-center gap-2 font-mono text-xs tabular-nums">
        <span className="text-emerald-700 dark:text-emerald-400">
          +{additions}
        </span>
        <span className="text-rose-700 dark:text-rose-400">−{deletions}</span>
      </span>
      <span className="flex h-1 w-full overflow-hidden rounded-full bg-muted/50">
        <span
          className="bg-emerald-500"
          style={{ width: `${additionsPct}%` }}
        />
        <span className="bg-rose-500" style={{ width: `${deletionsPct}%` }} />
      </span>
    </span>
  );
}
