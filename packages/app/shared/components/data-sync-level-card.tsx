"use client";

import {
  type DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import { Badge } from "@repo/design-system/components/ui/badge";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";
import { DATA_SYNC_LEVEL_COPY } from "../lib/data-sync-copy";
import { DataLineRow } from "./data-line-row";

export function DataSyncLevelCard({
  level,
  selected,
  control,
  htmlFor,
  className,
  visual,
}: {
  level: DataSyncLevel;
  selected: boolean;
  control: ReactNode;
  htmlFor?: string;
  className?: string;
  visual?: ReactNode;
}) {
  const copy = DATA_SYNC_LEVEL_COPY[level];

  return (
    <label
      className={cn(
        "flex w-full cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 text-left transition-colors",
        selected
          ? "border-primary/40 bg-primary/5 ring-3 ring-primary/15"
          : "border-border hover:border-primary/25",
        className
      )}
      htmlFor={htmlFor}
    >
      {control}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-sm">{copy.title}</span>
          {dataSyncLevelBadge(level)}
        </span>
        <span className="text-foreground/80 text-sm leading-relaxed">
          {copy.description}
        </span>
        {visual ? <span className="mt-3 flex">{visual}</span> : null}
        <span className="mt-3 flex flex-col gap-1.5">
          {copy.dataLines.map((line) => (
            <DataLineRow
              as="span"
              key={line.label}
              kind={line.kind}
              label={line.label}
            />
          ))}
        </span>
        {copy.caveat ? (
          <span className="mt-2.5 text-muted-foreground text-xs">
            {copy.caveat}
          </span>
        ) : null}
      </span>
    </label>
  );
}

export function dataSyncLevelBadge(level: DataSyncLevel): ReactNode {
  if (level === RECOMMENDED_DATA_SYNC_LEVEL) {
    return <Badge variant="success">Recommended</Badge>;
  }
  return null;
}
