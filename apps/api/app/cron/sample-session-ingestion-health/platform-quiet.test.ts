import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  computeTargetGroupBy: vi.fn(),
  computeTargetCount: vi.fn(),
  organizationFindMany: vi.fn(),
  emitTelemetryMetric: vi.fn(),
  withDb: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));

import {
  activeOrgRow,
  group,
  hoursAgo,
  type IngestGroup,
  lastSeenGroup,
  metricsEmitted,
  NOW,
  ORG_STALLED,
  type PresenceGroup,
  routeGroupBy,
} from "@/__tests__/support/cron/sample-session-ingestion-health/service.test-fixtures";
import {
  SESSION_INGESTION_STALL_THRESHOLD_HOURS,
  sampleSessionIngestionHealth,
} from "./service";

function pinGroups(
  ingestGroups: IngestGroup[],
  lastSeenGroups?: PresenceGroup[]
): void {
  routeGroupBy(mocks.computeTargetGroupBy, ingestGroups, lastSeenGroups);
}

function emittedMetrics(metric: string) {
  return metricsEmitted(mocks.emitTelemetryMetric, metric);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);

  pinGroups([]);
  mocks.computeTargetCount.mockResolvedValue(0);
  mocks.organizationFindMany.mockResolvedValue([]);
  mocks.withDb.mockImplementation(
    (
      fn: (db: {
        computeTarget: {
          groupBy: typeof mocks.computeTargetGroupBy;
          count: typeof mocks.computeTargetCount;
        };
        organization: { findMany: typeof mocks.organizationFindMany };
      }) => unknown
    ) =>
      fn({
        computeTarget: {
          groupBy: mocks.computeTargetGroupBy,
          count: mocks.computeTargetCount,
        },
        organization: { findMany: mocks.organizationFindMany },
      })
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sampleSessionIngestionHealth — platform-quiet withholding (ISS-4829)", () => {
  it("ISS-4829: a platform-wide quiet period does NOT fire the zero-active page", async () => {
    const quietAge = SESSION_INGESTION_STALL_THRESHOLD_HOURS + 30;
    pinGroups(
      [
        group("org-quiet-a", hoursAgo(quietAge)),
        group("org-quiet-b", hoursAgo(quietAge)),
      ],
      [
        lastSeenGroup("org-quiet-a", hoursAgo(0.05), hoursAgo(quietAge)),
        lastSeenGroup("org-quiet-b", hoursAgo(0.05), hoursAgo(quietAge)),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([
      activeOrgRow("org-quiet-a"),
      activeOrgRow("org-quiet-b"),
    ]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.activeOrgCount).toBe(0);
    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(2);
    expect(summary.fleetPresentOrgCount).toBe(2);
    expect(summary.platformQuiet).toBe(true);
    expect(emittedMetrics(FilterToken.SessionIngestionActiveOrgs)).toEqual([]);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 0,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
  });

  it("ISS-4829: a genuinely dark platform (nothing ingesting, no fleet reachable) STILL fires the zero-active page", async () => {
    const quietAge = SESSION_INGESTION_STALL_THRESHOLD_HOURS + 30;
    pinGroups(
      [
        group("org-quiet-a", hoursAgo(quietAge)),
        group("org-quiet-b", hoursAgo(quietAge)),
      ],
      [
        lastSeenGroup("org-quiet-a", hoursAgo(quietAge)),
        lastSeenGroup("org-quiet-b", hoursAgo(quietAge)),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([
      activeOrgRow("org-quiet-a"),
      activeOrgRow("org-quiet-b"),
    ]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.quietOrgCount).toBe(2);
    expect(summary.fleetPresentOrgCount).toBe(0);
    expect(summary.platformQuiet).toBe(false);
    expect(emittedMetrics(FilterToken.SessionIngestionActiveOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionActiveOrgs,
        value: 0,
        windowHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
        quietOrgCount: 2,
      },
    ]);
  });

  it("ISS-4829: a stalled platform with zero active orgs STILL fires the zero-active page", async () => {
    pinGroups([
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 3)),
    ]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.activeOrgCount).toBe(0);
    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.platformQuiet).toBe(false);
    expect(emittedMetrics(FilterToken.SessionIngestionActiveOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionActiveOrgs,
        value: 0,
        windowHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
        quietOrgCount: 0,
      },
    ]);
  });
});
