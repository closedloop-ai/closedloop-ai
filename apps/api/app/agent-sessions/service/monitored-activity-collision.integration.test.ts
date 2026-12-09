import { randomUUID } from "node:crypto";
import { Harness } from "@repo/api/src/types/agent-component";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { MonitoredSessionActivityEventKind } from "@repo/api/src/types/branch-activity-kind";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  type SyncedBranchArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import type { SyncedMonitoredSessionActivityEvent } from "@repo/api/src/types/session-monitored-activity";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { persistSessionCommitRefs } from "./artifact-links/commit-links";
import {
  MONITORED_ACTIVITY_COLLISION_HANDLED_EVENT,
  monitoredActivityCollisionHandledThrottle,
} from "./monitored-session-activity-collisions";
import {
  canonicalLegacyMonitoredSourceEventId,
  MonitoredActivityOutcome,
} from "./monitored-session-activity-persistence";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const emitTelemetryMetric = vi.hoisted(() => vi.fn());

vi.mock("./artifact-links/commit-links", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./artifact-links/commit-links")>();
  return {
    ...actual,
    persistSessionCommitRefs: vi.fn(actual.persistSessionCommitRefs),
  };
});

vi.mock("@repo/observability/telemetry/metrics", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/observability/telemetry/metrics")
  >()),
  emitTelemetryMetric,
}));

const REPOSITORY = "closedloop-ai/iss-14462";
const EXTERNAL_SESSION_ID = "iss14462-reindexed-session";
const STARTED_AT = "2026-10-20T10:00:00.000Z";
const FIRST_AT = "2026-10-20T10:05:00.000Z";
const SHIFTED_AT = "2026-10-20T10:09:00.000Z";
const QUIET_AT = "2026-10-20T10:01:00.000Z";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14462 monitored-activity collisions at ingest",
  () => {
    const tracker = createCommittedTestOrganizationTracker();

    beforeEach(() => {
      monitoredActivityCollisionHandledThrottle.clear();
      emitTelemetryMetric.mockClear();
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await tracker.cleanup();
    });

    it("stores a re-indexed event id as an extra atom, commits the session, and replays it idempotently", async () => {
      const fixture = await seed("reindexed");
      const quiet = branchRef(fixture.quietBranch, [
        event("message:3", QUIET_AT),
      ]);

      await upsertSessionsBatch(
        fixture.context,
        payload("2026-10-20T11:00:00.000Z", [
          quiet,
          branchRef(fixture.collidingBranch, [event("message:48", FIRST_AT)]),
        ])
      );
      expect(collisionMetrics()).toEqual([]);
      const firstDelivery = await atoms(fixture.organizationId);
      expect(canonical(firstDelivery)).toHaveLength(2);
      expect(aliases(firstDelivery)).toHaveLength(2);

      const warnings = vi.spyOn(log, "warn");
      const reindexed = payload("2026-10-20T12:00:00.000Z", [
        quiet,
        branchRef(fixture.collidingBranch, [
          event("message:48", SHIFTED_AT),
          event("message:50", FIRST_AT),
        ]),
      ]);
      await expect(
        upsertSessionsBatch(fixture.context, reindexed)
      ).resolves.toEqual({ persistedSessionIds: [EXTERNAL_SESSION_ID] });

      const secondDelivery = await atoms(fixture.organizationId);
      const colliding = canonical(secondDelivery).filter(
        (atom) => atom.branchArtifactId === fixture.collidingBranch.artifactId
      );
      expect(colliding.map((atom) => atom.occurredAt.toISOString())).toEqual([
        FIRST_AT,
        FIRST_AT,
        SHIFTED_AT,
      ]);
      const extra = colliding.filter((atom) =>
        atom.sourceEventId.startsWith("monitored_session_v2_collision:")
      );
      expect(extra).toHaveLength(1);
      expect(extra[0].occurredAt.toISOString()).toBe(SHIFTED_AT);
      expect(aliases(secondDelivery)).toHaveLength(3);
      const session = await readSession(fixture.computeTargetId);
      expect(session.sessionUpdatedAt.toISOString()).toBe(
        "2026-10-20T12:00:00.000Z"
      );
      expect(collisionMetrics()).toEqual([
        expect.objectContaining({
          organizationId: fixture.organizationId,
          computeTargetId: fixture.computeTargetId,
          count: 1,
          eventIdCollisionStoredCount: 1,
          legacyAliasSkippedCount: 0,
        }),
      ]);
      expect(collisionLogs(warnings)).toEqual([
        expect.objectContaining({
          reason: MonitoredActivityOutcome.EventIdCollisionStored,
          sessionArtifactId: session.artifactId,
          branchArtifactId: fixture.collidingBranch.artifactId,
          target: `branch:${REPOSITORY}:${fixture.collidingBranch.branchName}`,
          occurrences: 1,
        }),
      ]);

      emitTelemetryMetric.mockClear();
      await expect(
        upsertSessionsBatch(fixture.context, {
          ...reindexed,
          batchId: randomUUID(),
        })
      ).resolves.toEqual({ persistedSessionIds: [EXTERNAL_SESSION_ID] });
      const replay = await atoms(fixture.organizationId);
      expect(replay).toEqual(secondDelivery);
      expect(collisionMetrics()).toEqual([]);
    });

    it("skips a legacy alias slot another row holds and commits the session", async () => {
      const fixture = await seed("legacy-alias");
      await upsertSessionsBatch(
        fixture.context,
        payload("2026-10-20T11:00:00.000Z", [
          branchRef(fixture.quietBranch, [event("message:3", QUIET_AT)]),
        ])
      );
      const { artifactId: sessionArtifactId } = await readSession(
        fixture.computeTargetId
      );
      const shifted = event("message:7", SHIFTED_AT);
      await withDb((db) =>
        db.branchActivityAtom.create({
          data: {
            version: BranchActivityAtomVersion.V1,
            organizationId: fixture.organizationId,
            branchArtifactId: fixture.collidingBranch.artifactId,
            source: BranchActivitySource.MonitoredSession,
            sourceEventId: canonicalLegacyMonitoredSourceEventId(
              sessionArtifactId,
              shifted
            ),
            occurredAt: new Date(FIRST_AT),
            attributionKind: BranchActivityAttributionKind.Branch,
            completeness: BranchActivityEvidenceCompleteness.Complete,
          },
        })
      );
      const warnings = vi.spyOn(log, "warn");
      const shiftedDelivery = payload("2026-10-20T12:00:00.000Z", [
        branchRef(fixture.quietBranch, [event("message:3", QUIET_AT)]),
        branchRef(fixture.collidingBranch, [shifted]),
      ]);

      await expect(
        upsertSessionsBatch(fixture.context, shiftedDelivery)
      ).resolves.toEqual({ persistedSessionIds: [EXTERNAL_SESSION_ID] });

      const stored = await atoms(fixture.organizationId);
      expect(
        canonical(stored)
          .filter(
            (atom) =>
              atom.branchArtifactId === fixture.collidingBranch.artifactId
          )
          .map((atom) => atom.occurredAt.toISOString())
      ).toEqual([FIRST_AT, SHIFTED_AT]);
      expect(
        (
          await readSession(fixture.computeTargetId)
        ).sessionUpdatedAt.toISOString()
      ).toBe("2026-10-20T12:00:00.000Z");
      expect(collisionMetrics()).toEqual([
        expect.objectContaining({
          count: 1,
          eventIdCollisionStoredCount: 0,
          legacyAliasSkippedCount: 1,
        }),
      ]);
      expect(collisionLogs(warnings)).toEqual([
        expect.objectContaining({
          reason: MonitoredActivityOutcome.LegacyAliasSkipped,
          sessionArtifactId,
          branchArtifactId: fixture.collidingBranch.artifactId,
          target: `branch:${REPOSITORY}:${fixture.collidingBranch.branchName}`,
        }),
      ]);

      emitTelemetryMetric.mockClear();
      await upsertSessionsBatch(fixture.context, {
        ...shiftedDelivery,
        batchId: randomUUID(),
      });
      expect(collisionMetrics()).toEqual([]);
    });

    it("logs no collision whose slice rolled back", async () => {
      const fixture = await seed("rolled-back");
      await upsertSessionsBatch(
        fixture.context,
        payload("2026-10-20T11:00:00.000Z", [
          branchRef(fixture.collidingBranch, [event("message:48", FIRST_AT)]),
        ])
      );
      const before = await atoms(fixture.organizationId);
      const warnings = vi.spyOn(log, "warn");
      vi.mocked(persistSessionCommitRefs).mockRejectedValueOnce(
        new Error("commit refs failed")
      );

      await expect(
        upsertSessionsBatch(
          fixture.context,
          payload("2026-10-20T12:00:00.000Z", [
            branchRef(fixture.collidingBranch, [
              event("message:48", SHIFTED_AT),
            ]),
          ])
        )
      ).rejects.toThrow("commit refs failed");

      expect(await atoms(fixture.organizationId)).toEqual(before);
      expect(collisionLogs(warnings)).toEqual([]);
      expect(collisionMetrics()).toEqual([]);
    });

    it("claims no legacy alias for a record stored under a collision id", async () => {
      const fixture = await seed("collided-alias");
      await upsertSessionsBatch(
        fixture.context,
        payload("2026-10-20T11:00:00.000Z", [
          branchRef(fixture.collidingBranch, [event("message:48", FIRST_AT)]),
        ])
      );
      await withDb((db) =>
        db.branchActivityAtom.deleteMany({
          where: {
            organizationId: fixture.organizationId,
            compatibilityAliasForSourceEventId: { not: null },
          },
        })
      );

      await upsertSessionsBatch(
        fixture.context,
        payload("2026-10-20T12:00:00.000Z", [
          branchRef(fixture.collidingBranch, [event("message:48", SHIFTED_AT)]),
        ])
      );

      const stored = await atoms(fixture.organizationId);
      expect(canonical(stored)).toHaveLength(2);
      expect(aliases(stored)).toEqual([]);
    });

    async function seed(label: string) {
      const organizationId = await tracker.create();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id,
        `iss14462-${label}`
      );
      const [quietBranch, collidingBranch] = await seedBranches(
        organizationId,
        label
      );
      return {
        organizationId,
        computeTargetId,
        quietBranch,
        collidingBranch,
        context: { organizationId, userId: user.id, computeTargetId },
      };
    }
  }
);

function readSession(computeTargetId: string) {
  return withDb((db) =>
    db.sessionDetail.findFirstOrThrow({
      where: { computeTargetId, externalSessionId: EXTERNAL_SESSION_ID },
      select: { artifactId: true, sessionUpdatedAt: true },
    })
  );
}

type SeededBranch = { artifactId: string; branchName: string };

async function seedBranches(
  organizationId: string,
  label: string
): Promise<SeededBranch[]> {
  const branches = ["quiet", "colliding"].map((role) => ({
    artifactId: randomUUID(),
    branchName: `feat/iss-14462-${label}-${role}`,
  }));
  await withDb(async (db) => {
    await db.artifact.createMany({
      data: branches.map((branch) => ({
        id: branch.artifactId,
        organizationId,
        type: ArtifactType.Branch,
        name: branch.branchName,
        status: GitHubPRState.Open,
      })),
    });
    await db.branchDetail.createMany({
      data: branches.map((branch) => ({
        artifactId: branch.artifactId,
        organizationId,
        repositoryFullName: REPOSITORY,
        branchName: branch.branchName,
      })),
    });
  });
  return branches;
}

function atoms(organizationId: string) {
  return withDb((db) =>
    db.branchActivityAtom.findMany({
      where: { organizationId, source: BranchActivitySource.MonitoredSession },
      orderBy: [{ occurredAt: "asc" }, { sourceEventId: "asc" }],
      select: {
        branchArtifactId: true,
        sourceEventId: true,
        compatibilityAliasForSourceEventId: true,
        occurredAt: true,
      },
    })
  );
}

type StoredAtom = Awaited<ReturnType<typeof atoms>>[number];

function canonical(rows: readonly StoredAtom[]): StoredAtom[] {
  return rows.filter((row) => row.compatibilityAliasForSourceEventId === null);
}

function aliases(rows: readonly StoredAtom[]): StoredAtom[] {
  return rows.filter((row) => row.compatibilityAliasForSourceEventId !== null);
}

function collisionMetrics(): unknown[] {
  return emitTelemetryMetric.mock.calls
    .map(([metric]) => metric)
    .filter(
      (metric) =>
        metric.metric === SessionSyncMetric.MonitoredActivityCollisionHandled
    );
}

function collisionLogs(warnings: { mock: { calls: unknown[][] } }): unknown[] {
  return warnings.mock.calls
    .filter(
      ([message]) => message === MONITORED_ACTIVITY_COLLISION_HANDLED_EVENT
    )
    .map(([, fields]) => fields);
}

function event(
  position: string,
  occurredAt: string
): SyncedMonitoredSessionActivityEvent {
  return {
    kind: MonitoredSessionActivityEventKind.UserReference,
    sourceEventId: position,
    occurredAt,
    completeness: BranchActivityEvidenceCompleteness.Complete,
  };
}

function branchRef(
  branch: SeededBranch,
  events: SyncedMonitoredSessionActivityEvent[]
): SyncedBranchArtifactRef {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPOSITORY,
    branchName: branch.branchName,
    method: ArtifactRefMethod.McpToolCall,
    relation: ArtifactRefRelation.Reviewed,
    monitoredSessionActivity: {
      completeness: BranchActivityEvidenceCompleteness.Complete,
      events,
    },
  };
}

function payload(
  updatedAt: string,
  artifactRefs: SyncedBranchArtifactRef[]
): DesktopAgentSessionsPayload {
  const session: SyncedAgentSession = {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "ISS-14462 re-indexed session",
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss14462",
    startedAt: STARTED_AT,
    updatedAt,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    artifactRefs,
  };
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
}
