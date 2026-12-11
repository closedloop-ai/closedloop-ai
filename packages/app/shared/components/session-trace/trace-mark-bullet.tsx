"use client";

import { cn } from "@repo/design-system/lib/utils";
import { createContext, type ReactNode, useContext } from "react";
import type { DotColor } from "./activity-dot-rendering";
import { SessionTimelineMarkSwatch } from "./timeline-mark-swatch";

export const TraceMarkPalette = {
  SessionTimeline: "session-timeline",
  BranchTimeline: "branch-timeline",
} as const;
export type TraceMarkPalette =
  (typeof TraceMarkPalette)[keyof typeof TraceMarkPalette];

const TraceMarkPaletteContext = createContext<TraceMarkPalette>(
  TraceMarkPalette.SessionTimeline
);

export function TraceMarkPaletteProvider({
  children,
  palette,
}: Readonly<{ children: ReactNode; palette: TraceMarkPalette }>) {
  return (
    <TraceMarkPaletteContext.Provider value={palette}>
      {children}
    </TraceMarkPaletteContext.Provider>
  );
}

const BRANCH_BULLET_CLASS: Readonly<Record<DotColor, string | null>> = {
  b: null,
  g: "d-g",
  r: "d-r",
};

export function TraceMarkBullet({ color }: Readonly<{ color: DotColor }>) {
  const palette = useContext(TraceMarkPaletteContext);
  if (palette === TraceMarkPalette.BranchTimeline) {
    return (
      <span
        aria-hidden
        className={cn("st-sys-dot", BRANCH_BULLET_CLASS[color])}
      />
    );
  }
  return <SessionTimelineMarkSwatch className="st-sys-dot" color={color} />;
}
