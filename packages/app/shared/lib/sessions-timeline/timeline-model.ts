import type { BranchSession } from "@repo/api/src/types/branch";
import type { TimelineScale as TimelineScaleType } from "@repo/app/shared/lib/timeline-column-clock";

const MS_PER_MINUTE = 60_000;
export const MAX_TIMELINE_DAYS = 90;
export const MAX_TIMELINE_SPAN_MS = MAX_TIMELINE_DAYS * 24 * 60 * MS_PER_MINUTE;
export const OWNER_UNATTRIBUTED_KEY = "__unattributed__";

export const TimelineGrouping = {
  SessionOwner: "session-owner",
  ActivityPhase: "activity-phase",
  SessionGroup: "session-group",
} as const;
export type TimelineGrouping =
  (typeof TimelineGrouping)[keyof typeof TimelineGrouping];

export const DEFAULT_TIMELINE_GROUPING = TimelineGrouping.SessionOwner;

export const TIMELINE_GROUPING_OPTIONS: readonly {
  readonly label: string;
  readonly value: TimelineGrouping;
}[] = [
  { label: "Session owner", value: TimelineGrouping.SessionOwner },
  { label: "Activity phase", value: TimelineGrouping.ActivityPhase },
];

export type TimelineSegment = {
  key: string;
  label: string;
  owner: string | null;
  value: number;
  input: number;
  output: number;
  cache: number;
  color: string;
  costUnavailable: boolean;
  hasKnownCost: boolean;
};

export type TimelineColumn = {
  hourStart: string;
  total: number;
  segments: TimelineSegment[];
  isGap: boolean;
  hasConcurrency: boolean;
};

export type SessionTimeline = {
  columns: TimelineColumn[];
  allColumns: readonly TimelineColumn[];
  maxTotal: number;
  startMs: number | null;
  endMs: number | null;
  fullStartMs: number | null;
  fullEndMs: number | null;
  columnMs: number;
  windowStart: number;
  maxWindowStart: number;
  totalColumns: number;
  chartableCostUsd: number | null;
  peakColumnCostUsd: number | null;
  nonBucketableSessions: TimelineSessionIdentity[];
  truncatedSessions: TimelineSessionIdentity[];
  distinctSessionCount: number;
};

export type TimelineWindowOptions = {
  readonly scale?: TimelineScaleType;
  readonly windowStart?: number;
};

export type TimelineSessionGroupBy = {
  readonly label: string;
  readonly groupFor: (sessionId: string) => TimelineSessionGroup | null;
};
export type TimelineSessionGroup = {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly sortRank: number;
};
export type TimelineBuildOptions = TimelineWindowOptions & {
  readonly sessionGroupBy?: TimelineSessionGroupBy;
};

export type TimelineSessionIdentity = Pick<
  BranchSession,
  "name" | "navigableRef" | "sessionId" | "slug"
>;

export type TimelineBucket = {
  label: string;
  owner: string | null;
  cost: number;
  input: number;
  output: number;
  cache: number;
  color: string;
  costUnavailable: boolean;
  hasKnownCost: boolean;
  sortRank: number;
};
export type ColumnTimelineBucket = Map<number, Map<string, TimelineBucket>>;
