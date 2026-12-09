"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function RailNotice({
  children,
  icon: Icon,
  role,
  tone,
}: Readonly<{
  children: ReactNode;
  icon: LucideIcon;
  role?: "alert";
  tone: RailNoticeTone;
}>) {
  return (
    <div
      className="flex items-start gap-2 rounded-md border bg-muted/25 p-3"
      data-slot="branch-comments-notice"
      role={role}
    >
      <Icon
        aria-hidden
        className={`mt-0.5 size-4 shrink-0 ${RAIL_NOTICE_ICON_TONE[tone]}`}
      />
      <div>{children}</div>
    </div>
  );
}

export const RailNoticeTone = {
  Neutral: "neutral",
  Warning: "warning",
} as const;
export type RailNoticeTone =
  (typeof RailNoticeTone)[keyof typeof RailNoticeTone];

const RAIL_NOTICE_ICON_TONE: Record<RailNoticeTone, string> = {
  [RailNoticeTone.Neutral]: "text-muted-foreground",
  [RailNoticeTone.Warning]: "text-warning-foreground",
};
