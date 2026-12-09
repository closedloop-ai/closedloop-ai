import { z } from "zod";
import {
  DASHBOARD_FLAG_SET,
  dashboardTourSeenStorageKey,
  readRawFlag,
} from "../dashboard-storage-keys";

export const DashboardTourRecord = {
  FirstRun: "first-run",
  Dismissed: "dismissed",
} as const;
export type DashboardTourRecord =
  (typeof DashboardTourRecord)[keyof typeof DashboardTourRecord];

const dismissalSchema = z.literal(DASHBOARD_FLAG_SET);

export function readDashboardTourRecord(): DashboardTourRecord {
  return dismissalSchema.safeParse(readRawFlag(dashboardTourSeenStorageKey))
    .success
    ? DashboardTourRecord.Dismissed
    : DashboardTourRecord.FirstRun;
}
