import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionArtifactLinkKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { describe, expect, it, vi } from "vitest";
import {
  AUTHORITATIVE_REPOSITORY,
  EVENT,
  LONG_STANDING_HOLD_START,
  ORGANIZATION_ID,
  persistenceTx,
  pullRequestRef,
  SESSION_ARTIFACT_ID,
  WITHIN_HOLD_CEILING,
} from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import { buildSyncedSession } from "@/__tests__/support/agent-sessions/service.test-harness";
import { MONITORED_ACTIVITY_HOLD_CEILING_MS } from "./monitored-activity-hold-ceiling";
import {
  emptyMonitoredActivityOutcomeCounts,
  MonitoredActivityOutcome,
} from "./monitored-session-activity-persistence";
import { persistSessionSliceLinks } from "./session-slice-links";

vi.mock("./artifact-links/repository-authority", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("./artifact-links/repository-authority")
  >()),
  resolveSessionRepositoryIdentity: vi.fn(() =>
    Promise.resolve(AUTHORITATIVE_REPOSITORY)
  ),
}));

const SYNC_TIMESTAMP = WITHIN_HOLD_CEILING;

const PAST_HOLD_CEILING = new Date(
  Date.parse(EVENT.occurredAt) + MONITORED_ACTIVITY_HOLD_CEILING_MS + 60_000
);

describe("persistSessionSliceLinks", () => {
  it("holds a target the PR lane deferred, on the lane's own report", async () => {
    const { tx } = persistenceTx();

    const links = await persistSessionSliceLinks(
      {
        ...tx,
        artifactLink: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      } as never,
      {
        artifactId: SESSION_ARTIFACT_ID,
        computeTargetId: "compute-target-1",
        organizationId: ORGANIZATION_ID,
        monitoredActivityHeldSince: LONG_STANDING_HOLD_START,
        session: buildSyncedSession({ artifactRefs: [pullRequestRef()] }),
        shouldUpdatePullRequestLinks: false,
        shouldUpdateStorybookStoryLinks: true,
        slugMap: new Map(),
        syncTimestamp: SYNC_TIMESTAMP,
      }
    );

    expect(links.retryRequired).toBe(true);
    expect(links.monitoredActivityOutcomeCounts).toEqual({
      ...emptyMonitoredActivityOutcomeCounts(),
      [MonitoredActivityOutcome.TargetNotMaterialized]: 1,
      [MonitoredActivityOutcome.TargetRetryRequired]: 1,
    });
  });

  it("opens the stored hold start on the delivery that first holds", async () => {
    const { tx } = persistenceTx();
    const update = vi.fn().mockResolvedValue({});

    await persistSessionSliceLinks(
      {
        ...tx,
        artifactLink: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        sessionDetail: { update },
      } as never,
      {
        artifactId: SESSION_ARTIFACT_ID,
        computeTargetId: "compute-target-1",
        organizationId: ORGANIZATION_ID,
        monitoredActivityHeldSince: null,
        session: buildSyncedSession({ artifactRefs: [pullRequestRef()] }),
        shouldUpdatePullRequestLinks: false,
        shouldUpdateStorybookStoryLinks: true,
        slugMap: new Map(),
        syncTimestamp: SYNC_TIMESTAMP,
      }
    );

    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({
      where: { artifactId: SESSION_ARTIFACT_ID },
      data: { monitoredActivityHeldSince: SYNC_TIMESTAMP },
    });
  });

  it("lets the ceiling bind across a split whose first part carries no carrier", async () => {
    const { tx } = persistenceTx();
    let storedHeldSince: Date | null = LONG_STANDING_HOLD_START;
    const update = vi.fn(
      ({ data }: { data: { monitoredActivityHeldSince: Date | null } }) => {
        storedHeldSince = data.monitoredActivityHeldSince;
        return Promise.resolve({});
      }
    );
    const sliceTx = {
      ...tx,
      artifactLink: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      sessionDetail: { update },
    } as never;
    const { monitoredSessionActivity: _stripped, ...carrierlessRef } =
      pullRequestRef();
    const deliver = (index: number, artifactRefs: SyncedArtifactRef[]) =>
      persistSessionSliceLinks(sliceTx, {
        artifactId: SESSION_ARTIFACT_ID,
        computeTargetId: "compute-target-1",
        organizationId: ORGANIZATION_ID,
        monitoredActivityHeldSince: storedHeldSince,
        session: buildSyncedSession({
          artifactRefs,
          chunk: { index, total: 2 },
        }),
        shouldUpdatePullRequestLinks: false,
        shouldUpdateStorybookStoryLinks: true,
        slugMap: new Map(),
        syncTimestamp: PAST_HOLD_CEILING,
      });

    await deliver(0, [carrierlessRef]);
    const page = await deliver(1, [pullRequestRef()]);

    expect(update).toHaveBeenCalledTimes(1);
    expect(storedHeldSince).toBeNull();
    expect(page.retryRequired).toBe(false);
    expect(
      page.monitoredActivityOutcomeCounts[
        MonitoredActivityOutcome.TargetHoldExpired
      ]
    ).toBe(1);
  });

  it("leaves the story links of a newer snapshot alone when this one is stale", async () => {
    // A stale delivery must not reach the story lane at all. The mock has no
    // story-detail delegate, so a lane that ran its find-or-create would throw.
    const { tx } = persistenceTx();
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const storyRef: SyncedArtifactRef = {
      kind: ArtifactRefTargetKind.StorybookStory,
      storyId: "primitives-badge",
      deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
      method: ArtifactRefMethod.UrlInMessage,
      relation: ArtifactRefRelation.Input,
    };

    await persistSessionSliceLinks(
      {
        ...tx,
        artifactLink: {
          deleteMany,
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      } as never,
      {
        artifactId: SESSION_ARTIFACT_ID,
        computeTargetId: "compute-target-1",
        organizationId: ORGANIZATION_ID,
        monitoredActivityHeldSince: null,
        session: buildSyncedSession({ artifactRefs: [storyRef] }),
        shouldUpdatePullRequestLinks: false,
        shouldUpdateStorybookStoryLinks: false,
        slugMap: new Map(),
        syncTimestamp: SYNC_TIMESTAMP,
      }
    );

    const storyLaneSweeps = deleteMany.mock.calls.filter(
      ([args]) =>
        args?.where?.metadata?.equals ===
        SessionArtifactLinkKind.SessionStorybookStory
    );
    expect(storyLaneSweeps).toEqual([]);
  });
});
