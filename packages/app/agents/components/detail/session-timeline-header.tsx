"use client";

import {
  SessionTimelineSummary,
  type SessionTimelineSummarySession,
} from "@repo/app/agents/components/detail/session-timeline-summary";
import type { TimelinePeakBucket } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import type { ReactNode } from "react";

export function SessionTimelineRegion({
  children,
  className,
  describedById,
}: Readonly<{
  children: ReactNode;
  className?: string;
  describedById?: string;
}>) {
  return (
    <section
      aria-describedby={describedById}
      aria-labelledby={SESSION_TIMELINE_HEADING_ID}
      className={className}
    >
      {children}
    </section>
  );
}

export function SessionTimelineHeading({
  peakBucket,
  summarySession,
}: Readonly<{
  peakBucket: TimelinePeakBucket | null;
  summarySession: SessionTimelineSummarySession;
}>) {
  return (
    <div className="sd3-act-head">
      <h2 className="sd3-act-title" id={SESSION_TIMELINE_HEADING_ID}>
        Session Timeline
      </h2>
      <SessionTimelineSummary
        peakBucket={peakBucket}
        session={summarySession}
      />
    </div>
  );
}

export const SESSION_TIMELINE_HEADING_ID = "session-timeline-heading";

export const SESSION_TIMELINE_LEGEND_ID = "session-timeline-legend";
