import type { DashboardTourAnchor } from "../../../insights/components/overview/dashboard-tour-anchors";

export type TourStep = {
  sel: DashboardTourAnchor;
  eyebrow?: string;
  title: string;
  body: string;
};

export type TourAnchoredStep = TourStep;

export const TourCloseReason = {
  Done: "done",
  Skip: "skip",
  Empty: "empty",
} as const;
export type TourCloseReason =
  (typeof TourCloseReason)[keyof typeof TourCloseReason];
