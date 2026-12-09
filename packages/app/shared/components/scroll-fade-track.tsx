"use client";

import { useScrollFade } from "@repo/app/shared/hooks/use-scroll-fade";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

type ScrollFadeTrackProps = {
  children?: ReactNode;
  className?: string;
  trackClassName?: string;
  scrollableRegionLabel?: string;
};

export function ScrollFadeTrack({
  children,
  className,
  trackClassName,
  scrollableRegionLabel,
}: ScrollFadeTrackProps) {
  const {
    ref: scrollRef,
    showTopFade: showStartFade,
    showBottomFade: showEndFade,
    isScrollable,
  } = useScrollFade("horizontal");
  const regionProps = buildScrollableRegionProps(
    scrollableRegionLabel,
    isScrollable
  );

  return (
    <div
      className={cn("relative flex min-w-0 max-w-full items-center", className)}
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-background to-transparent transition-opacity duration-200",
          showStartFade ? "opacity-100" : "opacity-0"
        )}
      />
      <div
        className={cn(
          "flex min-w-0 max-w-full items-center gap-2 overflow-x-auto",
          regionProps && `rounded-sm ${CHIP_FOCUS_RING_CLASS}`,
          regionProps && "px-6",
          trackClassName
        )}
        ref={scrollRef}
        {...regionProps}
      >
        {children}
      </div>
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-background to-transparent transition-opacity duration-200",
          showEndFade ? "opacity-100" : "opacity-0"
        )}
      />
    </div>
  );
}

function buildScrollableRegionProps(
  scrollableRegionLabel: string | undefined,
  isScrollable: boolean
): { "aria-label": string; role: "group"; tabIndex: number } | undefined {
  if (scrollableRegionLabel == null || !isScrollable) {
    return;
  }
  return {
    "aria-label": scrollableRegionLabel,
    role: "group",
    tabIndex: 0,
  };
}
