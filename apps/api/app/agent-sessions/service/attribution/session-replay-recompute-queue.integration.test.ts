import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { Harness } from "@repo/api/src/types/agent-component";
import type {
  SyncedActivitySegmentRow,
  SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { OperationSource } from "@repo/api/src/types/attribution-evidence";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  OPERATION_EVIDENCE_EXTRACTOR_VERSION,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { afterEach, describe, expect, it, vi } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  allocationIngestPayload,
  ingestedSessionId,
} from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import { GIT_PUSH_METHOD } from "@/__tests__/utils/branch-identity-sql-fixture";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "../../service";
import { persistSessionActivitySegments } from "../activity-segment-persistence";
import {
  takeRecordedAllocationInvalidations,
  withSessionAllocationInvalidation,
} from "./allocation-invalidation-sink";
import "./invalidate-session-allocations";

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(true)
    ),
  })
);

const sessionDerive = vi.hoisted(() => ({ fails: false }));
vi.mock("./derive-implementation-evidence", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./derive-implementation-evidence")>();
  return {
    ...actual,
    deriveImplementationEvidence: (
      ...args: Parameters<typeof actual.deriveImplementationEvidence>
    ) =>
      sessionDerive.fails && "sessionIds" in args[1]
        ? Promise.reject(new Error("iss13922 derive failure"))
        : actual.deriveImplementationEvidence(...args),
  };
});

const REPOSITORY = "acme/iss13922-replay";
const BRANCH = "feat/iss13922-replay";
const MODEL = "claude-sonnet-4-20250514";
const STARTED_AT = "2026-11-05T15:00:00.000Z";
const UPDATED_AT = "2026-11-05T16:00:00.000Z";
const LATER_UPDATED_AT = "2026-11-09T17:00:00.000Z";
const STARTED_MS = Date.parse(STARTED_AT);
const tracker = createCommittedTestOrganizationTracker();

type TokenEvent = NonNullable<SyncedAgentSession["tokenEvents"]>[number];

const TOKEN_EVENT_CORRECTIONS: [string, Partial<TokenEvent>][] = [
  ["its cost evidence", { estimatedCostUsd: 0.75 }],
  [
    "its source identity",
    {
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Available,
        scheme: claudeTranscriptEntryUuidScheme,
        sourceRecordIds: ["iss13922-entry-0", "iss13922-entry-0-split"],
      },
    },
  ],
  ["its agent owner", { agentExternalId: "iss13922-subagent" }],
];

const DETAIL_CHANGES: [
  string,
  (session: SyncedAgentSession) => Partial<SyncedAgentSession>,
][] = [
  [
    "cost",
    (session) => ({
      tokenUsageByModel: session.tokenUsageByModel.map((usage) => ({
        ...usage,
        estimatedCostUsd: 2.5,
      })),
    }),
  ],
  ["start time", () => ({ startedAt: "2026-11-05T15:30:00.000Z" })],
  ["harness", () => ({ harness: Harness.Codex })],
];

type Fixture = {
  organizationId: string;
  context: { organizationId: string; userId: string; computeTargetId: string };
};

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13922 allocation recompute requests on a replayed sync",
  () => {
    afterEach(() => {
      sessionDerive.fails = false;
      return tracker.cleanup();
    });

    it("queues nothing for an exact replay of the 11-09 burst shape", async () => {
      const fixture = await seed();
      const burst = [
        burstSession("pushed", { tokenEvents: 12, branch: true }),
        burstSession("small", { tokenEvents: 3 }),
        burstSession("no-usage", { tokenEvents: 0 }),
      ];
      await sync(fixture, burst);
      expect(await queued(fixture)).toEqual(
        await sessionIds(fixture, ["pushed", "small", "no-usage"])
      );
      await clearQueue(fixture);
      const before = await rowIds(fixture);

      await sync(fixture, burst);

      expect(await queued(fixture)).toEqual([]);
      const after = await rowIds(fixture);
      expect(after.segments).toHaveLength(before.segments.length);
      expect(after.segments).not.toEqual(before.segments);
      expect(after.implementation).toHaveLength(1);
      expect(after.implementation).not.toEqual(before.implementation);
    });

    it("queues a session that gained a token event", async () => {
      const fixture = await seed();
      const base = burstSession("insert", { tokenEvents: 2 });
      await sync(fixture, [base]);
      await clearQueue(fixture);

      await sync(fixture, [
        { ...base, tokenEvents: [...(base.tokenEvents ?? []), tokenEvent(9)] },
      ]);

      expect(await queued(fixture)).toEqual(
        await sessionIds(fixture, ["insert"])
      );
    });

    it.each(TOKEN_EVENT_CORRECTIONS)(
      "queues a session whose stored token event changed %s",
      async (_change, correction) => {
        const fixture = await seed();
        const base = burstSession("update", { tokenEvents: 2 });
        await sync(fixture, [base]);
        await clearQueue(fixture);

        await sync(fixture, [
          {
            ...base,
            updatedAt: LATER_UPDATED_AT,
            tokenEvents: (base.tokenEvents ?? []).map((event, index) =>
              index === 0 ? { ...event, ...correction } : event
            ),
          },
        ]);

        expect(await queued(fixture)).toEqual(
          await sessionIds(fixture, ["update"])
        );
      }
    );

    it("queues a session whose replaced tiling differs", async () => {
      const fixture = await seed();
      const base = burstSession("replace", { tokenEvents: 2 });
      await sync(fixture, [base]);
      await clearQueue(fixture);

      await sync(fixture, [
        {
          ...base,
          activitySegmentRows: (base.activitySegmentRows ?? []).map(
            (row, index) =>
              index === 1 ? { ...row, phase: ACTIVITY_PHASE.Review } : row
          ),
        },
      ]);

      expect(await queued(fixture)).toEqual(
        await sessionIds(fixture, ["replace"])
      );
    });

    it.each(DETAIL_CHANGES)(
      "queues a session whose stored %s changed",
      async (_column, change) => {
        const fixture = await seed();
        const base = burstSession("detail", { tokenEvents: 2 });
        await sync(fixture, [base]);
        await clearQueue(fixture);

        await sync(fixture, [
          { ...base, ...change(base), updatedAt: LATER_UPDATED_AT },
        ]);

        expect(await queued(fixture)).toEqual(
          await sessionIds(fixture, ["detail"])
        );
      }
    );

    it("queues a session newly implementing a branch", async () => {
      const fixture = await seed();
      const base = burstSession("newly-pushed", { tokenEvents: 2 });
      await sync(fixture, [base]);
      await clearQueue(fixture);

      await sync(fixture, [
        { ...base, artifactRefs: [branchRef()], updatedAt: LATER_UPDATED_AT },
      ]);

      expect(await queued(fixture)).toEqual(
        await sessionIds(fixture, ["newly-pushed"])
      );
    });

    it("records a later tiling chunk only while it appends rows", async () => {
      const fixture = await seed();
      const agentSessionId = await createTestSessionDetail({
        organizationId: fixture.organizationId,
        userId: fixture.context.userId,
        label: "iss13922-append",
      });
      const slice = {
        activitySegmentRows: [segment(0, 4), segment(1, 4)],
        chunk: { index: 1, total: 2 },
      } as SyncedAgentSession;
      const append = () =>
        recordedSessions(fixture, () =>
          withDb.tx((tx) =>
            persistSessionActivitySegments(
              tx,
              agentSessionId,
              fixture.organizationId,
              slice,
              false
            )
          )
        );

      expect(await append()).toEqual([agentSessionId]);
      expect(await append()).toEqual([]);
    });

    it("clears a pending request when an identical sync's derive settles", async () => {
      const fixture = await seed();
      const pushed = burstSession("settles", { tokenEvents: 2, branch: true });
      await sync(fixture, [pushed]);
      await clearQueue(fixture);
      const [sessionId] = await sessionIds(fixture, ["settles"]);

      sessionDerive.fails = true;
      await sync(fixture, [pushed]);
      sessionDerive.fails = false;
      expect(await pendingFlags(fixture)).toEqual([
        { sessionArtifactId: sessionId, implementationPending: true },
      ]);

      await sync(fixture, [pushed]);

      expect(await pendingFlags(fixture)).toEqual([
        { sessionArtifactId: sessionId, implementationPending: false },
      ]);
    });

    it("queues only the sessions a mixed batch changed", async () => {
      const fixture = await seed();
      const unchanged = burstSession("unchanged", {
        tokenEvents: 2,
        branch: true,
      });
      const inserted = burstSession("inserted", { tokenEvents: 2 });
      const retiled = burstSession("retiled", { tokenEvents: 0 });
      await sync(fixture, [unchanged, inserted, retiled]);
      await clearQueue(fixture);

      await sync(fixture, [
        unchanged,
        {
          ...inserted,
          tokenEvents: [...(inserted.tokenEvents ?? []), tokenEvent(7)],
        },
        { ...retiled, activitySegmentRows: [segment(0, 4)] },
      ]);

      expect(await queued(fixture)).toEqual(
        await sessionIds(fixture, ["inserted", "retiled"])
      );
    });
  }
);

async function seed(): Promise<Fixture> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss13922-replay"
  );
  const [owner, name] = REPOSITORY.split("/");
  await withDb(async (db) => {
    await db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}`,
          fullName: REPOSITORY,
        }),
        owner,
        name,
        htmlUrl: `https://github.com/${REPOSITORY}`,
      },
      select: { id: true },
    });
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: BRANCH,
        status: BranchStatus.Open,
        createdById: user.id,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: REPOSITORY,
        branchName: BRANCH,
      },
      select: { artifactId: true },
    });
  });
  return {
    organizationId,
    context: { organizationId, userId: user.id, computeTargetId },
  };
}

function burstSession(
  label: string,
  shape: { tokenEvents: number; branch?: boolean }
): SyncedAgentSession {
  const tokenEvents = Array.from({ length: shape.tokenEvents }, (_, index) =>
    tokenEvent(index)
  );
  return {
    externalSessionId: `iss13922-${label}`,
    name: `ISS-13922 ${label}`,
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: `/tmp/iss13922-${label}`,
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: [],
    tokenUsageByModel:
      shape.tokenEvents === 0
        ? []
        : [
            {
              model: MODEL,
              inputTokens: 10 * shape.tokenEvents,
              outputTokens: 20 * shape.tokenEvents,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              estimatedCostUsd: 0.25 * shape.tokenEvents,
            },
          ],
    tokenEvents,
    activitySegmentRows: [0, 1, 2, 3].map((index) => segment(index, 4)),
    ...(shape.branch ? { artifactRefs: [branchRef()] } : {}),
    operationEvidence: {
      extractorVersion: OPERATION_EVIDENCE_EXTRACTOR_VERSION,
      digest: label.padEnd(64, "0").slice(0, 64),
      coverage: {
        harness: "claude",
        evidencePathSupported: true,
        closedloopMcpCalls: 0,
        shellCallsWithOperationIds: 0,
        directApiShellCommands: 0,
        unsupportedToolNames: {},
        claimsDroppedByCap: 0,
      },
      claims: shape.branch
        ? [
            {
              claimKey: `claude:implementation:${BRANCH}`,
              source: OperationClaimSource.ImplementationJoin,
              branch: BRANCH,
              requestKeys: [],
            },
          ]
        : [],
    },
  };
}

function tokenEvent(index: number): TokenEvent {
  return {
    externalEventId: `iss13922-event-${index}`,
    model: MODEL,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0.25,
    createdAt: new Date(STARTED_MS + index * 1000).toISOString(),
    sourceIdentity: {
      availability: TokenSourceIdentityAvailability.Available,
      scheme: claudeTranscriptEntryUuidScheme,
      sourceRecordIds: [`iss13922-entry-${index}`],
    },
  };
}

function segment(index: number, version: number): SyncedActivitySegmentRow {
  return {
    phase: index % 2 === 0 ? ACTIVITY_PHASE.Implement : ACTIVITY_PHASE.Explore,
    startMs: STARTED_MS + index * 60_000,
    endMs: STARTED_MS + (index + 1) * 60_000,
    confidence: 0.8,
    evidenceLayers: ["structural"],
    version,
    workItemRef: null,
    subagentId: null,
  };
}

function branchRef(): NonNullable<SyncedAgentSession["artifactRefs"]>[number] {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPOSITORY,
    branchName: BRANCH,
    method: GIT_PUSH_METHOD,
    relation: ArtifactRefRelation.Created,
    observedAt: UPDATED_AT,
  };
}

async function sync(
  fixture: Fixture,
  sessions: SyncedAgentSession[]
): Promise<void> {
  const [first] = sessions;
  if (!first) {
    throw new Error("a sync batch needs a session");
  }
  await agentSessionsService.upsertSessions(fixture.context, {
    ...allocationIngestPayload(first),
    sessionCount: sessions.length,
    sessions,
  });
}

async function queued(fixture: Fixture): Promise<string[]> {
  const rows = await withDb((db) =>
    db.sessionAllocationRecomputeRequest.findMany({
      where: { organizationId: fixture.organizationId },
      select: { sessionArtifactId: true },
    })
  );
  return rows.map((row) => row.sessionArtifactId).sort();
}

async function pendingFlags(
  fixture: Fixture
): Promise<{ sessionArtifactId: string; implementationPending: boolean }[]> {
  return await withDb((db) =>
    db.sessionAllocationRecomputeRequest.findMany({
      where: { organizationId: fixture.organizationId },
      select: { sessionArtifactId: true, implementationPending: true },
      orderBy: { sessionArtifactId: "asc" },
    })
  );
}

async function sessionIds(
  fixture: Fixture,
  labels: readonly string[]
): Promise<string[]> {
  const ids = await Promise.all(
    labels.map((label) =>
      ingestedSessionId(fixture.organizationId, `iss13922-${label}`)
    )
  );
  return ids.sort();
}

async function recordedSessions(
  fixture: Fixture,
  run: () => Promise<unknown>
): Promise<string[]> {
  let recorded: string[] = [];
  await withSessionAllocationInvalidation(async () => {
    await run();
    recorded = [
      ...(takeRecordedAllocationInvalidations().get(fixture.organizationId)
        ?.sessionIds ?? []),
    ];
  });
  return recorded;
}

async function clearQueue(fixture: Fixture): Promise<void> {
  await withDb((db) =>
    db.sessionAllocationRecomputeRequest.deleteMany({
      where: { organizationId: fixture.organizationId },
    })
  );
}

async function rowIds(
  fixture: Fixture
): Promise<{ segments: string[]; implementation: string[] }> {
  const where = {
    session: { artifact: { organizationId: fixture.organizationId } },
  };
  const [segments, implementation] = await withDb((db) =>
    Promise.all([
      db.agentSessionActivitySegment.findMany({
        where,
        select: { id: true },
        orderBy: { id: "asc" },
      }),
      db.agentSessionOperationEvidence.findMany({
        where: { ...where, source: OperationSource.Repository },
        select: { id: true },
        orderBy: { id: "asc" },
      }),
    ])
  );
  return {
    segments: segments.map((row) => row.id),
    implementation: implementation.map((row) => row.id),
  };
}
