"use client"

import * as React from "react"
import { Progress as ProgressPrimitive } from "radix-ui"

import { cn } from "@closedloop-ai/design-system/lib/utils"

const ProgressTone = {
  Default: "default",
  Neutral: "neutral",
  Success: "success",
  Warning: "warning",
  Destructive: "destructive",
} as const

type ProgressTone = (typeof ProgressTone)[keyof typeof ProgressTone]

type ProgressToneStyles = {
  track: string
  fill: string
  hatch: string
  sheen: string
}

const PROGRESS_TONE_STYLES = {
  [ProgressTone.Default]: {
    track: "bg-primary/20",
    fill: "bg-primary",
    hatch: "text-primary",
    sheen: "via-primary/60",
  },
  [ProgressTone.Neutral]: {
    track: "bg-muted-foreground/20",
    fill: "bg-muted-foreground",
    hatch: "text-muted-foreground",
    sheen: "via-muted-foreground/60",
  },
  [ProgressTone.Success]: {
    track: "bg-success/20",
    fill: "bg-success",
    hatch: "text-success",
    sheen: "via-success/60",
  },
  [ProgressTone.Warning]: {
    track: "bg-warning/20",
    fill: "bg-warning",
    hatch: "text-warning",
    sheen: "via-warning/60",
  },
  [ProgressTone.Destructive]: {
    track: "bg-destructive/20",
    fill: "bg-destructive",
    hatch: "text-destructive",
    sheen: "via-destructive/60",
  },
} as const satisfies Record<ProgressTone, ProgressToneStyles>

type ProgressProps = React.ComponentProps<typeof ProgressPrimitive.Root> & {
  paused?: boolean
  sweep?: boolean
  tone?: ProgressTone
}

function Progress({
  className,
  max = 100,
  paused = false,
  sweep = false,
  tone = ProgressTone.Default,
  value,
  ...props
}: ProgressProps) {
  const resolvedMax = resolveProgressMax(max)
  const resolvedValue = resolveProgressValue(value, resolvedMax)
  const toneStyles = PROGRESS_TONE_STYLES[tone]
  const showSheen = !paused && (resolvedValue === null || sweep)

  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        "relative h-2 w-full overflow-hidden rounded-full",
        toneStyles.track,
        className
      )}
      max={resolvedMax}
      value={resolvedValue}
      {...props}
    >
      {resolvedValue === null ? (
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          data-paused={paused ? "true" : undefined}
          className={cn(
            "progress-hatch absolute inset-0 rounded-full",
            toneStyles.hatch
          )}
        />
      ) : (
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className={cn("h-full w-full flex-1 transition-all", toneStyles.fill)}
          style={{
            transform: `translateX(-${100 - (resolvedValue / resolvedMax) * 100}%)`,
          }}
        />
      )}
      {showSheen ? (
        <span
          aria-hidden="true"
          data-slot="progress-sheen"
          className={cn(
            "motion-safe:animate-progress-indeterminate absolute inset-y-0 left-0 hidden w-1/3 bg-gradient-to-r from-transparent to-transparent motion-safe:block",
            toneStyles.sheen
          )}
        />
      ) : null}
    </ProgressPrimitive.Root>
  )
}

const DEFAULT_PROGRESS_MAX = 100

function resolveProgressMax(max: number | undefined): number {
  return typeof max === "number" && Number.isFinite(max) && max > 0
    ? max
    : DEFAULT_PROGRESS_MAX
}

function resolveProgressValue(
  value: number | null | undefined,
  max: number
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value > max) {
    return null
  }
  return Math.max(0, value)
}

export { Progress, ProgressTone }
