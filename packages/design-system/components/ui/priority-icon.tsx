"use client";

import * as React from "react";
import type { PriorityValue } from "@closedloop-ai/design-system/lib/priority-order";
import { cn } from "@closedloop-ai/design-system/lib/utils";

type PriorityLevel = PriorityValue;

interface PriorityIconProps extends React.SVGAttributes<SVGSVGElement> {
  priority: string;
  size?: number;
}

function PriorityIcon({
  priority,
  size = 16,
  className,
  ...props
}: PriorityIconProps) {
  if (priority === "URGENT") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="-2 -2 20 20"
        fill="none"
        className={cn("shrink-0", className)}
        data-slot="priority-icon"
        {...props}
      >
        <rect
          x={1}
          y={0}
          width={14}
          height={16}
          rx={1.5}
          fill="currentColor"
        />
        <rect
          x={7}
          y={3}
          width={2}
          height={7}
          rx={1}
          style={{ fill: "var(--background, #fff)" }}
        />
        <rect
          x={7}
          y={11.5}
          width={2}
          height={2}
          rx={1}
          style={{ fill: "var(--background, #fff)" }}
        />
      </svg>
    );
  }

  const activeCount = ACTIVE_BARS.get(priority) ?? 3;

  return (
    <svg
      width={size}
      height={size}
      viewBox="-2 -2 20 20"
      fill="none"
      className={cn("shrink-0", className)}
      data-slot="priority-icon"
      {...props}
    >
      <rect
        x={1}
        y={10}
        width={3}
        height={6}
        rx={1.5}
        fill="currentColor"
        opacity={activeCount >= 1 ? 1 : 0.3}
      />
      <rect
        x={6.5}
        y={6}
        width={3}
        height={10}
        rx={1.5}
        fill="currentColor"
        opacity={activeCount >= 2 ? 1 : 0.3}
      />
      <rect
        x={12}
        y={0}
        width={3}
        height={16}
        rx={1.5}
        fill="currentColor"
        opacity={activeCount >= 3 ? 1 : 0.3}
      />
    </svg>
  );
}

const ACTIVE_BAR_COUNT: Readonly<
  Record<Exclude<PriorityValue, "URGENT">, number>
> = { LOW: 1, MEDIUM: 2, HIGH: 3 };

const ACTIVE_BARS: ReadonlyMap<string, number> = new Map(
  Object.entries(ACTIVE_BAR_COUNT)
);

export { PriorityIcon };
export type { PriorityIconProps, PriorityLevel };
