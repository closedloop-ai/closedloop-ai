"use client";

import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useEffect, useState } from "react";

export const FEATURE_FLAG_SETTLE_TIMEOUT_MS = 10_000;

export function useFeatureFlagSettleDeadline(waiting = true): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!waiting) {
      setElapsed(false);
      return;
    }
    const timer = globalThis.setTimeout(() => {
      setElapsed(true);
    }, FEATURE_FLAG_SETTLE_TIMEOUT_MS);
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [waiting]);

  return waiting && elapsed;
}

type FeatureFlagPendingProps = {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
};

export function FeatureFlagPending({
  label,
  className,
  children,
}: FeatureFlagPendingProps) {
  return (
    <div
      aria-label={label}
      className={cn("flex flex-col gap-3", className)}
      role="status"
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
