import type { MonitoredActivityTarget } from "./monitored-activity-target.ts";

export type SessionUntrackedRepositoryTarget = MonitoredActivityTarget & {
  url?: string;
};
