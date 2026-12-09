"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export function LoadingPlaceholderSlot({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span aria-hidden className="relative inline-flex shrink-0" inert>
      <span className="invisible inline-flex">{children}</span>
      <Skeleton className={cn("absolute inset-0 rounded-md", className)} />
    </span>
  );
}
