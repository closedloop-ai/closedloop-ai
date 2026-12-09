"use client";

import type { BadgeProps } from "@closedloop-ai/design-system/components/ui/badge";
import { Badge } from "@closedloop-ai/design-system/components/ui/badge";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { Tone } from "../types";

const TONE_BADGE_VARIANT: Record<Tone, NonNullable<BadgeProps["variant"]>> = {
  default: "neutral",
  success: "success",
  warning: "warning",
  danger: "error",
  info: "info",
  accent: "accent",
  muted: "muted",
};

type ToneBadgeProps = {
  label: string;
  tone?: Tone;
  pulse?: boolean;
  pulseRing?: boolean;
  showDot?: boolean;
} & Omit<
  React.ComponentProps<typeof Badge>,
  "variant" | "children"
>;

export function ToneBadge({
  label,
  tone = "default",
  pulse = false,
  pulseRing = false,
  showDot = true,
  className,
  onBlur,
  onFocus,
  ...passthrough
}: ToneBadgeProps) {
  return (
    <Badge
      className={cn(
        "h-6 gap-1.5 rounded-full px-2.5 font-semibold text-[11px] tracking-[0.01em]",
        pulseRing && STATUS_PULSE_RING_CLASS_NAME,
        className
      )}
      onBlur={(event) => {
        onBlur?.(event);
        if (pulseRing) {
          STATUS_PULSE_RING_FOCUS_ORIGIN_HANDLERS.onBlur(event);
        }
      }}
      onFocus={(event) => {
        onFocus?.(event);
        if (pulseRing) {
          STATUS_PULSE_RING_FOCUS_ORIGIN_HANDLERS.onFocus(event);
        }
      }}
      variant={TONE_BADGE_VARIANT[tone]}
      {...passthrough}
    >
      {showDot ? <StatusDot aria-hidden="true" pulse={pulse} /> : null}
      {label}
    </Badge>
  );
}

const dotToneClasses: Record<Tone, string> = {
  default: "bg-foreground",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  accent: "bg-primary",
  muted: "bg-muted-foreground",
};

export function StatusDot({
  tone,
  pulse = false,
  className,
  ...passthrough
}: {
  tone?: Tone;
  pulse?: boolean;
} & React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        tone ? dotToneClasses[tone] : "bg-current",
        pulse && STATUS_PULSE_CLASS,
        className
      )}
      {...passthrough}
    />
  );
}

const STATUS_PULSE_CLASS =
  "animate-status-pulse motion-reduce:animate-none" as const;

const STATUS_PULSE_RING_CLASS =
  "motion-safe:animate-status-pulse-ring" as const;

const STATUS_PULSE_RING_REDUCED_MOTION_CLASS =
  "motion-reduce:ring-2 motion-reduce:ring-current/55" as const;

const STATUS_PULSE_RING_FOCUS_CLASS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" as const;

const STATUS_PULSE_RING_POINTER_FOCUS_ATTRIBUTE = "data-pointer-focus";

const STATUS_PULSE_RING_POINTER_FOCUS_CLASS =
  "data-pointer-focus:outline-none" as const;

function focusArrivedByPointer(element: HTMLElement): boolean {
  try {
    return !element.matches(":focus-visible");
  } catch {
    return false;
  }
}

export const STATUS_PULSE_RING_FOCUS_ORIGIN_HANDLERS = {
  onFocus: (event: React.FocusEvent<HTMLElement>) => {
    event.currentTarget.toggleAttribute(
      STATUS_PULSE_RING_POINTER_FOCUS_ATTRIBUTE,
      focusArrivedByPointer(event.currentTarget)
    );
  },
  onBlur: (event: React.FocusEvent<HTMLElement>) => {
    event.currentTarget.removeAttribute(
      STATUS_PULSE_RING_POINTER_FOCUS_ATTRIBUTE
    );
  },
} as const;

export const STATUS_PULSE_RING_CLASS_NAME = cn(
  STATUS_PULSE_RING_CLASS,
  STATUS_PULSE_RING_REDUCED_MOTION_CLASS,
  STATUS_PULSE_RING_FOCUS_CLASS,
  STATUS_PULSE_RING_POINTER_FOCUS_CLASS
);

export const STATUS_PULSE_RING_HOST_CLASS_NAME = cn(
  "motion-safe:[&_[data-slot=badge]]:animate-status-pulse-ring",
  "motion-reduce:[&_[data-slot=badge]]:ring-2 motion-reduce:[&_[data-slot=badge]]:ring-current/55",
  STATUS_PULSE_RING_FOCUS_CLASS,
  STATUS_PULSE_RING_POINTER_FOCUS_CLASS
);
