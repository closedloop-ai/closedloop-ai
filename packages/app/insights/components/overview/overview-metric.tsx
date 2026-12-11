"use client";

import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export function OverviewMetric({
  label,
  value,
  detail,
  className,
  valueMuted = false,
}: {
  label: string;
  value: string;
  detail: ReactNode;
  className?: string;
  valueMuted?: boolean;
}) {
  const DetailTag = typeof detail === "string" ? "p" : "div";
  return (
    <div className={cn("space-y-1", className)}>
      <p className="font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.12em]">
        {label}
      </p>
      <p
        className={cn(
          "truncate text-2xl tracking-tight",
          valueMuted ? "font-normal text-muted-foreground" : "font-semibold"
        )}
        title={value}
      >
        {value}
      </p>
      <DetailTag className="text-muted-foreground text-sm">{detail}</DetailTag>
    </div>
  );
}
