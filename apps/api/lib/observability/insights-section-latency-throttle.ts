import type {
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
} from "@repo/api/src/types/insights";
import type { SessionAnalyticsSection } from "@repo/api/src/types/session-analytics";
import {
  type EmissionThrottleFlushCause,
  FixedWindowEmissionThrottle,
} from "./fixed-window-emission-throttle";
import { emitInsightsSectionLatencySuppressed } from "./insights-metrics";

export const INSIGHTS_SECTION_LATENCY_WINDOW_MS = 60_000;
export const INSIGHTS_SECTION_LATENCY_MAX_ENTRIES = 10_000;

const KEY_DELIMITER = "|";

export type InsightsSectionLatencyKeyParts = {
  section: InsightsSection | SessionAnalyticsSection;
  period: InsightsPeriod;
  scope: InsightsScope;
};

export type InsightsSectionLatencyThrottleDecision = {
  emit: boolean;
  flushedSuppressedCount: number;
};

export type InsightsSectionLatencyFlushHandler = (
  parts: InsightsSectionLatencyKeyParts,
  suppressedCount: number,
  cause: EmissionThrottleFlushCause
) => void;

export type InsightsSectionLatencyThrottleOptions = {
  windowMs?: number;
  maxEntries?: number;
  onFlush?: InsightsSectionLatencyFlushHandler;
};

export class InsightsSectionLatencyThrottle {
  private readonly throttle: FixedWindowEmissionThrottle<InsightsSectionLatencyKeyParts>;

  constructor(options: InsightsSectionLatencyThrottleOptions = {}) {
    this.throttle =
      new FixedWindowEmissionThrottle<InsightsSectionLatencyKeyParts>({
        windowMs: options.windowMs ?? INSIGHTS_SECTION_LATENCY_WINDOW_MS,
        maxEntries: options.maxEntries ?? INSIGHTS_SECTION_LATENCY_MAX_ENTRIES,
        onFlush: options.onFlush,
      });
  }

  record(
    orgId: string,
    parts: InsightsSectionLatencyKeyParts,
    now: number
  ): InsightsSectionLatencyThrottleDecision {
    return this.throttle.record(
      [orgId, parts.section, parts.period, parts.scope].join(KEY_DELIMITER),
      parts,
      now
    );
  }

  drainExpired(now: number): number {
    return this.throttle.drainExpired(now);
  }

  get size(): number {
    return this.throttle.size;
  }

  clear(): void {
    this.throttle.clear();
  }
}

export const insightsSectionLatencyThrottle =
  new InsightsSectionLatencyThrottle({
    onFlush: (parts, suppressedCount) =>
      emitInsightsSectionLatencySuppressed({ ...parts, suppressedCount }),
  });
