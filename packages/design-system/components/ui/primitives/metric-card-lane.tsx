import type { ReactNode } from "react";
import { cn } from "@closedloop-ai/design-system/lib/utils";

export type MetricCardLaneProps = {
  label: ReactNode;
  value: ReactNode;
  share?: ReactNode;
  muted?: boolean;
  className?: string;
};

export function MetricCardLane({
  label,
  value,
  share,
  muted = false,
  className,
}: MetricCardLaneProps) {
  return (
    <>
      <dt
        className={cn(
          "min-w-0 text-sm leading-snug",
          muted ? "text-muted-foreground" : "text-foreground",
          className
        )}
      >
        {label}
      </dt>
      <dd className="text-right text-muted-foreground text-xs tabular-nums">
        {share}
      </dd>
      <dd className="text-right text-foreground text-sm tabular-nums">
        {value}
      </dd>
    </>
  );
}

export function MetricCardLaneList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-2",
        className
      )}
    >
      {children}
    </dl>
  );
}
