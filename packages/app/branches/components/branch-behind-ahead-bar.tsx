"use client";

import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import type { ReactNode } from "react";

export type BranchBehindAheadBarProps = {
  behind: number | null;
  ahead: number | null;
};

export function BranchBehindAheadBar({
  behind,
  ahead,
}: BranchBehindAheadBarProps): ReactNode {
  if (behind == null || ahead == null) {
    return <GridEmptyValue />;
  }
  return (
    <span className="flex items-center gap-2 font-mono text-muted-foreground text-xs">
      <span className="flex items-center">
        <ArrowDownIcon className="size-3" />
        {behind}
      </span>
      <span className="flex items-center">
        <ArrowUpIcon className="size-3" />
        {ahead}
      </span>
    </span>
  );
}
