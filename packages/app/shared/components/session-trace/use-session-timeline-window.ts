"use client";

import { resolveSessionTimelineAxisEnd } from "@repo/app/shared/lib/session-trace/timeline-duration";
import {
  resolveSessionTimelineWindow,
  type SessionTimelineWindow,
  type SessionTimelineWindowSource,
} from "@repo/app/shared/lib/session-trace/timeline-window-bounds";
import { useMemo } from "react";

export type SessionTimelineWindowState = {
  readonly end: Date | string | null;
  readonly start: Date | string | null;
  readonly window: SessionTimelineWindow | null;
};

export function useSessionTimelineWindow(
  session: SessionTimelineWindowSource
): SessionTimelineWindowState {
  return useMemo(() => resolveTimelineAxis(session), [session]);
}

export function resolveTimelineAxis(
  session: SessionTimelineWindowSource
): SessionTimelineWindowState {
  const window = resolveSessionTimelineWindow(session);
  if (!window) {
    return {
      end: resolveSessionTimelineAxisEnd(
        session.endedAt,
        session.lastActivityAt,
        session.updatedAt
      ),
      start: session.startedAt ?? null,
      window: null,
    };
  }
  return {
    end: new Date(window.endMs),
    start: new Date(window.startMs),
    window,
  };
}
