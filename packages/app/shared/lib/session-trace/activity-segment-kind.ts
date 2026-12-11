export const ActivitySegmentKind = {
  Active: "active",
  Idle: "idle",
  Unavailable: "unavailable",
} as const;
export type ActivitySegmentKind =
  (typeof ActivitySegmentKind)[keyof typeof ActivitySegmentKind];
