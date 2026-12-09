import type { Mock } from "vitest";

export const MS_PER_HOUR = 60 * 60 * 1000;
export const NOW = new Date("2026-07-31T12:00:00.000Z");

export const ORG_ACTIVE = "org-active";
export const ORG_STALLED = "org-stalled";
export const ORG_DORMANT = "org-dormant";

export type GroupByArgs = {
  _max?: {
    lastAgentSessionSyncAt?: true;
    lastSeenAt?: true;
    lastAgentSessionSyncAttemptAt?: true;
  };
};

export type IngestGroup = {
  organizationId: string;
  _max: { lastAgentSessionSyncAt: Date | null };
};

export type PresenceGroup = {
  organizationId: string;
  _max: {
    lastSeenAt: Date | null;
    lastAgentSessionSyncAttemptAt: Date | null;
  };
};

export function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * MS_PER_HOUR);
}

export function group(
  organizationId: string,
  lastSync: Date | null
): IngestGroup {
  return { organizationId, _max: { lastAgentSessionSyncAt: lastSync } };
}

export function lastSeenGroup(
  organizationId: string,
  lastSeenAt: Date | null,
  lastAttemptAt: Date | null = lastSeenAt
): PresenceGroup {
  return {
    organizationId,
    _max: { lastSeenAt, lastAgentSessionSyncAttemptAt: lastAttemptAt },
  };
}

export function freshHeartbeats(ingestGroups: IngestGroup[]): PresenceGroup[] {
  return ingestGroups.map((ingestGroup) =>
    lastSeenGroup(ingestGroup.organizationId, NOW)
  );
}

export function activeOrgRow(id: string) {
  return { id };
}

export function routeGroupBy(
  groupByMock: Mock,
  ingestGroups: IngestGroup[],
  lastSeenGroups: PresenceGroup[] = freshHeartbeats(ingestGroups)
): void {
  groupByMock.mockImplementation((args: GroupByArgs) => {
    if (args._max?.lastSeenAt) {
      return Promise.resolve(lastSeenGroups);
    }
    return Promise.resolve(ingestGroups);
  });
}

export function metricsEmitted(emitMock: Mock, metric: string) {
  return emitMock.mock.calls
    .map(([payload]) => payload)
    .filter((payload) => payload.metric === metric);
}
