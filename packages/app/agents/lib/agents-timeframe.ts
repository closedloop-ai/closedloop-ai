import { AGENT_COMPONENT_INVENTORY_CAP } from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_PAGE_SIZE } from "@repo/api/src/utils/agent-component-page-data";
import {
  DateRange,
  dateRangeToLookbackDays,
  getStartDateForRange,
} from "../../shared/lib/format-utils";

export const AGENT_INVENTORY_FETCH_LIMIT = AGENT_COMPONENT_INVENTORY_CAP;

export const AGENTS_PAGE_SIZE = AGENT_COMPONENT_PAGE_SIZE;

export const AGENTS_TIME_RANGE_DEFAULT: DateRange = DateRange.AllTime;

export function getAgentsRangeStartIso(
  range: DateRange,
  now: Date = new Date()
): string | undefined {
  return getStartDateForRange(range, now);
}

export function getAgentsPrecedingRangeIso(
  range: DateRange,
  now: Date = new Date()
): { prevStart: string; prevEnd: string } | undefined {
  const days = dateRangeToLookbackDays(range);
  if (days === null) {
    return undefined;
  }
  const prevEnd = new Date(now);
  prevEnd.setDate(prevEnd.getDate() - days);
  const prevStart = new Date(now);
  prevStart.setDate(prevStart.getDate() - days * 2);
  return {
    prevStart: prevStart.toISOString(),
    prevEnd: prevEnd.toISOString(),
  };
}
