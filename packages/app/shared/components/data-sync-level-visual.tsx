"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { cn } from "@repo/design-system/lib/utils";
import {
  ArrowRightIcon,
  CloudIcon,
  CloudOffIcon,
  LaptopIcon,
} from "lucide-react";
import { DATA_SYNC_LEVEL_COPY } from "../lib/data-sync-copy";

export function DataSyncLevelVisual({
  className,
  level,
}: {
  className?: string;
  level: DataSyncLevel;
}) {
  const copy = DATA_SYNC_LEVEL_COPY[level];
  const uploads = copy.dataLines.some((line) => line.kind === "sync");
  const CloudGlyph = uploads ? CloudIcon : CloudOffIcon;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex w-full items-center gap-2 rounded-lg bg-muted/40 px-3 py-2",
        className
      )}
      data-level={level}
      data-slot="data-sync-level-visual"
    >
      <LaptopIcon className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex flex-1 gap-1">
        {copy.dataLines.map((line) => (
          <span
            className="h-2 flex-1 rounded-full bg-muted-foreground/45"
            data-collected=""
            key={line.label}
          />
        ))}
      </span>
      <span className="flex size-3.5 shrink-0">
        {uploads ? (
          <ArrowRightIcon className="size-3.5 text-foreground" />
        ) : null}
      </span>
      <span className="flex flex-1 gap-1">
        {copy.dataLines.map((line) => (
          <span
            className={cn(
              "h-2 flex-1 rounded-full",
              line.kind === "sync"
                ? "bg-foreground/80"
                : "border border-muted-foreground/60 border-dashed"
            )}
            data-cloud-slot=""
            data-uploaded={line.kind === "sync" || undefined}
            key={line.label}
          />
        ))}
      </span>
      <CloudGlyph
        className={cn(
          "size-4 shrink-0",
          uploads ? "text-foreground" : "text-muted-foreground"
        )}
      />
    </span>
  );
}
