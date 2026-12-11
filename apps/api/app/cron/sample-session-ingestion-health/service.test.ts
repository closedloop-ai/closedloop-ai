import { FilterToken } from "@repo/observability/telemetry/filter-tokens";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";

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
  type GroupByArgs,
  group,
  hoursAgo,
  type IngestGroup,
  lastSeenGroup,
  MS_PER_HOUR,
  metricsEmitted,
  NOW,
  ORG_ACTIVE,
  ORG_DORMANT,
  ORG_STALLED,
  type PresenceGroup,
  routeGroupBy,
} from "@/__tests__/support/cron/sample-session-ingestion-health/service.test-fixtures";
import {
  SESSION_INGESTION_DORMANT_AFTER_HOURS,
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

describe("sampleSessionIngestionHealth", () => {
  it("classifies orgs as active, stalled, or dormant by ingest age", async () => {
    pinGroups(
      [
        group(ORG_ACTIVE, hoursAgo(1)),
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1)
        ),
        group(ORG_DORMANT, hoursAgo(SESSION_INGESTION_DORMANT_AFTER_HOURS + 1)),
      ],
      [
        lastSeenGroup(ORG_ACTIVE, NOW),
        lastSeenGroup(ORG_STALLED, NOW),
        lastSeenGroup(
          ORG_DORMANT,
          hoursAgo(SESSION_INGESTION_DORMANT_AFTER_HOURS + 1)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([
      activeOrgRow(ORG_ACTIVE),
      activeOrgRow(ORG_STALLED),
      activeOrgRow(ORG_DORMANT),
    ]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary).toMatchObject({
      orgsWithIngestHistory: 3,
      activeOrgCount: 1,
      stalledOrgCount: 1,
      quietOrgCount: 0,
      dormantOrgCount: 1,
    });
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 1,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
    expect(emittedMetrics(FilterToken.SessionIngestionActiveOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionActiveOrgs,
        value: 1,
        windowHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
        quietOrgCount: 0,
      },
    ]);
  });

  it("treats an org exactly at the stall threshold as still active", async () => {
    pinGroups([
      group(ORG_ACTIVE, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS)),
    ]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_ACTIVE)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.activeOrgCount).toBe(1);
    expect(summary.stalledOrgCount).toBe(0);
  });

  it("reports a stalled org whose sync policy is disabled — the ISS-4537 shape", async () => {
    pinGroups([
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2)),
    ]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(1);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([
      {
        metric: FilterToken.SessionIngestionStaleness,
        orgId: ORG_STALLED,
        value: (SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2) * MS_PER_HOUR,
      },
    ]);
  });

  it("excludes never-synced devices from the date window instead of counting them as stalled", async () => {
    pinGroups([]);
    mocks.computeTargetCount.mockResolvedValue(7);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(mocks.computeTargetGroupBy).toHaveBeenCalledWith({
      by: ["organizationId"],
      where: { isCloudSentinel: false, lastAgentSessionSyncAt: { not: null } },
      _max: { lastAgentSessionSyncAt: true },
    });
    expect(mocks.computeTargetCount).toHaveBeenCalledWith({
      where: { isCloudSentinel: false, lastAgentSessionSyncAt: null },
    });
    expect(summary.neverIngestedTargetCount).toBe(7);
    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.orgsWithIngestHistory).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([]);
  });

  it("drops a group whose aggregate ingest timestamp is null rather than inventing one", async () => {
    pinGroups([
      group(ORG_ACTIVE, null),
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 3)),
    ]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.orgsWithIngestHistory).toBe(1);
    expect(mocks.organizationFindMany).toHaveBeenCalledWith({
      where: { active: true, id: { in: [ORG_STALLED] } },
      select: { id: true },
    });
  });

  it("skips orgs that no longer resolve as active", async () => {
    pinGroups([
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 4)),
    ]);
    mocks.organizationFindMany.mockResolvedValue([]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.orgsWithIngestHistory).toBe(0);
    expect(summary.stalledOrgCount).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([]);
  });

  it("clamps a future-dated sync timestamp to zero staleness", async () => {
    pinGroups([group(ORG_ACTIVE, new Date(NOW.getTime() + 5 * 60 * 1000))]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_ACTIVE)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.activeOrgCount).toBe(1);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([
      {
        metric: FilterToken.SessionIngestionStaleness,
        orgId: ORG_ACTIVE,
        value: 0,
      },
    ]);
  });

  it("caps per-org staleness samples and keeps the most stale orgs", async () => {
    const orgCount = 130;
    const groups: IngestGroup[] = [];
    const policies: Array<{ id: string }> = [];
    for (let index = 0; index < orgCount; index++) {
      const orgId = `org-${index}`;
      groups.push(group(orgId, hoursAgo(index / 60)));
      policies.push(activeOrgRow(orgId));
    }
    pinGroups(groups);
    mocks.organizationFindMany.mockResolvedValue(policies);

    const summary = await sampleSessionIngestionHealth(new Date());

    const staleness = emittedMetrics(FilterToken.SessionIngestionStaleness);
    expect(summary.orgsWithIngestHistory).toBe(orgCount);
    expect(summary.stalenessSamplesEmitted).toBe(100);
    expect(staleness).toHaveLength(100);
    expect(staleness[0].orgId).toBe(`org-${orgCount - 1}`);
    expect(staleness.some((payload) => payload.orgId === "org-0")).toBe(false);
  });

  it("never lets dormant orgs crowd stalled orgs out of the capped samples", async () => {
    const groups: IngestGroup[] = [];
    const policies: Array<{ id: string }> = [];
    const fleets: PresenceGroup[] = [];
    for (let index = 0; index < 120; index++) {
      const orgId = `dormant-${index}`;
      const ageHours = SESSION_INGESTION_DORMANT_AFTER_HOURS + 1 + index;
      groups.push(group(orgId, hoursAgo(ageHours)));
      fleets.push(lastSeenGroup(orgId, hoursAgo(ageHours)));
      policies.push(activeOrgRow(orgId));
    }
    groups.push(
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1))
    );
    fleets.push(lastSeenGroup(ORG_STALLED, NOW));
    policies.push(activeOrgRow(ORG_STALLED));
    pinGroups(groups, fleets);
    mocks.organizationFindMany.mockResolvedValue(policies);

    const summary = await sampleSessionIngestionHealth(new Date());

    const staleness = emittedMetrics(FilterToken.SessionIngestionStaleness);
    expect(summary.dormantOrgCount).toBe(120);
    expect(summary.stalledOrgCount).toBe(1);
    expect(staleness.map((payload) => payload.orgId)).toEqual([ORG_STALLED]);
    expect(summary.stalenessSamplesEmitted).toBe(1);
  });

  it("bounds the active-org IN and top-100 across a fleet larger than the bind-chunk width", async () => {
    const CHUNK_WIDTH = 1000;
    const activeCount = 3000;
    const stalledCount = 2000;
    const dormantCount = 1000;
    const totalOrgs = activeCount + stalledCount + dormantCount;
    const expectedChunks = Math.ceil(totalOrgs / CHUNK_WIDTH);

    const groups: IngestGroup[] = [];
    const lastSeenGroups: PresenceGroup[] = [];
    const policies: Array<{ id: string }> = [];

    for (let index = 0; index < activeCount; index++) {
      const orgId = `active-${index}`;
      groups.push(group(orgId, hoursAgo((index + 1) / 3600)));
      lastSeenGroups.push(lastSeenGroup(orgId, NOW));
      policies.push(activeOrgRow(orgId));
    }
    for (let index = 0; index < stalledCount; index++) {
      const orgId = `stalled-${index}`;
      groups.push(
        group(
          orgId,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1 + index / 1000)
        )
      );
      lastSeenGroups.push(lastSeenGroup(orgId, NOW));
      policies.push(activeOrgRow(orgId));
    }
    for (let index = 0; index < dormantCount; index++) {
      const orgId = `dormant-${index}`;
      const ageHours = SESSION_INGESTION_DORMANT_AFTER_HOURS + 1 + index;
      groups.push(group(orgId, hoursAgo(ageHours)));
      lastSeenGroups.push(lastSeenGroup(orgId, hoursAgo(ageHours)));
      policies.push(activeOrgRow(orgId));
    }

    const policyById = new Map(
      policies.map((policy) => [policy.id, policy] as const)
    );
    const policyFanout = { inFlight: 0, peak: 0 };
    mocks.organizationFindMany.mockImplementation(
      async (args: { where: { id: { in: string[] } } }) => {
        policyFanout.inFlight += 1;
        policyFanout.peak = Math.max(policyFanout.peak, policyFanout.inFlight);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        policyFanout.inFlight -= 1;
        return args.where.id.in
          .map((id) => policyById.get(id))
          .filter((policy) => policy !== undefined);
      }
    );

    const lastSeenById = new Map(
      lastSeenGroups.map((entry) => [entry.organizationId, entry] as const)
    );
    mocks.computeTargetGroupBy.mockImplementation(
      (
        args: GroupByArgs & { where?: { organizationId?: { in: string[] } } }
      ) => {
        if (args._max?.lastSeenAt) {
          const ids = args.where?.organizationId?.in ?? [];
          return Promise.resolve(
            ids
              .map((id) => lastSeenById.get(id))
              .filter((entry) => entry !== undefined)
          );
        }
        return Promise.resolve(groups);
      }
    );

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.orgsWithIngestHistory).toBe(totalOrgs);
    expect(summary.activeOrgCount).toBe(activeCount);
    expect(summary.stalledOrgCount).toBe(stalledCount);
    expect(summary.dormantOrgCount).toBe(dormantCount);

    const inArrays = mocks.organizationFindMany.mock.calls.map(
      ([args]) => args.where.id.in as string[]
    );
    expect(inArrays.length).toBe(expectedChunks);
    for (const idArray of inArrays) {
      expect(idArray.length).toBeLessThanOrEqual(CHUNK_WIDTH);
    }
    expect(inArrays.flat().sort()).toEqual(
      policies.map((policy) => policy.id).sort()
    );
    expect(expectedChunks).toBeGreaterThan(DB_FANOUT_MAX_CONCURRENCY);
    expect(policyFanout.peak).toBeGreaterThan(1);
    expect(policyFanout.peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);

    const heartbeatInArrays = mocks.computeTargetGroupBy.mock.calls
      .filter(([args]) => (args as GroupByArgs)._max?.lastSeenAt)
      .map(
        ([args]) =>
          (args as { where: { organizationId: { in: string[] } } }).where
            .organizationId.in
      );
    expect(heartbeatInArrays.length).toBe(expectedChunks);
    expect(heartbeatInArrays.flat().sort()).toEqual(
      policies.map((policy) => policy.id).sort()
    );

    const staleness = emittedMetrics(FilterToken.SessionIngestionStaleness);
    expect(summary.stalenessSamplesEmitted).toBe(100);
    expect(staleness).toHaveLength(100);
    const expectedTopIds: string[] = [];
    for (let index = 0; index < 100; index++) {
      expectedTopIds.push(`stalled-${stalledCount - 1 - index}`);
    }
    expect(staleness.map((payload) => payload.orgId)).toEqual(expectedTopIds);
    expect(
      staleness.some((payload) => payload.orgId.startsWith("dormant-"))
    ).toBe(false);
  });

  it("ISS-4830: keeps quiet orgs out of the staleness emission entirely", async () => {
    const ingestGroups: IngestGroup[] = [];
    const lastSeenGroups: PresenceGroup[] = [];
    const policies: Array<{ id: string }> = [];
    for (let index = 0; index < 120; index++) {
      const orgId = `quiet-${index}`;
      const ageHours =
        SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2 + index * 0.5;
      ingestGroups.push(group(orgId, hoursAgo(ageHours)));
      lastSeenGroups.push(lastSeenGroup(orgId, hoursAgo(ageHours)));
      policies.push(activeOrgRow(orgId));
    }
    ingestGroups.push(
      group(ORG_STALLED, hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1))
    );
    lastSeenGroups.push(lastSeenGroup(ORG_STALLED, hoursAgo(0.5)));
    policies.push(activeOrgRow(ORG_STALLED));
    pinGroups(ingestGroups, lastSeenGroups);
    mocks.organizationFindMany.mockResolvedValue(policies);

    const summary = await sampleSessionIngestionHealth(new Date());

    const staleness = emittedMetrics(FilterToken.SessionIngestionStaleness);
    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.quietOrgCount).toBe(120);
    expect(summary.stalenessSamplesEmitted).toBe(1);
    expect(staleness.map((payload) => payload.orgId)).toEqual([ORG_STALLED]);
    expect(
      staleness.some((payload) => payload.orgId.startsWith("quiet-"))
    ).toBe(false);
  });

  it("ISS-4678: does NOT count a quiet-but-healthy org (old ingest, no recent heartbeat) as stalled", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2)
        ),
      ],
      [
        lastSeenGroup(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(1);
    expect(summary.dormantOrgCount).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 0,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([]);
  });

  it("ISS-4678: DOES count an org past the threshold whose fleet is still present as stalled", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2)
        ),
      ],
      [lastSeenGroup(ORG_STALLED, hoursAgo(0.5))]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.quietOrgCount).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 1,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
  });

  it("ISS-4678: treats an org with no resolvable heartbeat as quiet, never stalled", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 2)
        ),
      ],
      []
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(1);
  });

  it("ISS-4678: a present fleet exactly at the activity window still counts as stalled", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1)
        ),
      ],
      [
        lastSeenGroup(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.quietOrgCount).toBe(0);
  });

  it("ISS-4678: never queries the fleet scan when no org has ingest history", async () => {
    const summary = await sampleSessionIngestionHealth(new Date());

    const lastSeenScans = mocks.computeTargetGroupBy.mock.calls.filter(
      ([args]) => (args as GroupByArgs)._max?.lastSeenAt
    );
    expect(lastSeenScans).toHaveLength(0);
    expect(summary.quietOrgCount).toBe(0);
  });

  it("ISS-4827: an idle-but-open desktop (fresh heartbeat, no ingest attempt) is QUIET, not stalled", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 12)
        ),
      ],
      [
        lastSeenGroup(
          ORG_STALLED,
          new Date(NOW.getTime() - 20 * 1000),
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 12)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(1);
    expect(summary.fleetPresentOrgCount).toBe(1);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 0,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
  });

  it("ISS-4827: a wedged sync queue (attempting, not landing) is still STALLED", async () => {
    pinGroups(
      [
        group(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 12)
        ),
      ],
      [
        lastSeenGroup(
          ORG_STALLED,
          hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 12),
          hoursAgo(0.25)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.quietOrgCount).toBe(0);
    expect(summary.fleetPresentOrgCount).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 1,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
    expect(emittedMetrics(FilterToken.SessionIngestionStaleness)).toEqual([
      {
        metric: FilterToken.SessionIngestionStaleness,
        orgId: ORG_STALLED,
        value: (SESSION_INGESTION_STALL_THRESHOLD_HOURS + 12) * MS_PER_HOUR,
      },
    ]);
  });

  it("ISS-4827: a pre-acceptance outage (both watermarks equally stale, fleet present) is QUIET, not stalled", async () => {
    const equallyStale = hoursAgo(SESSION_INGESTION_STALL_THRESHOLD_HOURS + 1);
    pinGroups(
      [group(ORG_STALLED, equallyStale)],
      [lastSeenGroup(ORG_STALLED, NOW, equallyStale)]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_STALLED)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(1);
    expect(summary.fleetPresentOrgCount).toBe(1);
    expect(summary.platformQuiet).toBe(true);
  });

  it("ISS-4831: a returning org with a fresh attempt and a failing ingest re-enters the monitored population", async () => {
    pinGroups(
      [
        group(
          ORG_DORMANT,
          hoursAgo(SESSION_INGESTION_DORMANT_AFTER_HOURS + 48)
        ),
      ],
      [lastSeenGroup(ORG_DORMANT, hoursAgo(0.05), hoursAgo(0.1))]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_DORMANT)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.stalledOrgCount).toBe(1);
    expect(summary.dormantOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(0);
    expect(emittedMetrics(FilterToken.SessionIngestionStalledOrgs)).toEqual([
      {
        metric: FilterToken.SessionIngestionStalledOrgs,
        value: 1,
        thresholdHours: SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      },
    ]);
  });

  it("ISS-4831: a genuinely churned org whose fleet is not attempting stays DORMANT", async () => {
    pinGroups(
      [
        group(
          ORG_DORMANT,
          hoursAgo(SESSION_INGESTION_DORMANT_AFTER_HOURS + 48)
        ),
      ],
      [
        lastSeenGroup(
          ORG_DORMANT,
          hoursAgo(SESSION_INGESTION_DORMANT_AFTER_HOURS + 48)
        ),
      ]
    );
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_DORMANT)]);

    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.dormantOrgCount).toBe(1);
    expect(summary.stalledOrgCount).toBe(0);
    expect(summary.quietOrgCount).toBe(0);
  });

  it("ISS-4827: reads both fleet signals in ONE grouped scan over non-sentinel targets", async () => {
    pinGroups([group(ORG_ACTIVE, hoursAgo(1))]);
    mocks.organizationFindMany.mockResolvedValue([activeOrgRow(ORG_ACTIVE)]);

    await sampleSessionIngestionHealth(new Date());

    expect(mocks.computeTargetGroupBy).toHaveBeenCalledWith({
      by: ["organizationId"],
      where: { isCloudSentinel: false, organizationId: { in: [ORG_ACTIVE] } },
      _max: { lastSeenAt: true, lastAgentSessionSyncAttemptAt: true },
    });
  });

  it("emits a zero active-org gauge when nothing is ingesting platform-wide", async () => {
    const summary = await sampleSessionIngestionHealth(new Date());

    expect(summary.activeOrgCount).toBe(0);
    expect(summary.platformQuiet).toBe(false);
    expect(mocks.organizationFindMany).not.toHaveBeenCalled();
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
