import type { RateLimit, SessionLimits } from "../types";
import {
  SessionLimitWindowLabel,
  SessionLimitWindowShortLabel,
} from "./window-labels";

export type SummaryBar = { title: string; limit: RateLimit };

export function selectSummaryBars(limits: SessionLimits): SummaryBar[] {
  const bars: SummaryBar[] = [];
  if (limits.fiveHour) {
    bars.push({
      title: SessionLimitWindowShortLabel.FiveHour,
      limit: limits.fiveHour,
    });
  }
  if (limits.sevenDay) {
    bars.push({
      title: SessionLimitWindowShortLabel.SevenDay,
      limit: limits.sevenDay,
    });
  }
  if (bars.length > 0) {
    return bars;
  }

  if (limits.sevenDaySonnet) {
    bars.push({
      title: SessionLimitWindowLabel.SevenDaySonnet,
      limit: limits.sevenDaySonnet,
    });
    return bars;
  }
  if (limits.sevenDayOpus) {
    bars.push({
      title: SessionLimitWindowLabel.SevenDayOpus,
      limit: limits.sevenDayOpus,
    });
    return bars;
  }
  if (limits.extraUsage?.isEnabled && limits.extraUsage.utilization !== null) {
    bars.push({
      title: SessionLimitWindowLabel.ExtraUsage,
      limit: { utilization: limits.extraUsage.utilization, resetsAt: null },
    });
  }
  return bars;
}
