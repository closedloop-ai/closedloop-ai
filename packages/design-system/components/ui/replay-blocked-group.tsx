"use client";

import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import { Children, type ReactNode } from "react";

export function ReplayBlockedGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  if (Children.toArray(children).length === 0) {
    return null;
  }
  return (
    <div className={className} {...SESSION_REPLAY_BLOCK_PROPS}>
      {children}
    </div>
  );
}
