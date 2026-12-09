import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  buildSessionChunk,
  createComputeTarget,
  ingestChunk,
  readPersistedChunkState,
  readPersistedTilingStartsMs,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";

const midSliceInterleave = vi.hoisted(
  (): { run: (() => Promise<void>) | null } => ({ run: null })
);
vi.mock("./service/degraded-metadata-merge", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./service/degraded-metadata-merge")>();
  return {
    ...actual,
    resolveDegradedMetadataPersist: async (
      ...args: Parameters<typeof actual.resolveDegradedMetadataPersist>
    ) => {
      const resolved = await actual.resolveDegradedMetadataPersist(...args);
      const hook = midSliceInterleave.run;
      midSliceInterleave.run = null;
      await hook?.();
      return resolved;
    },
  };
});

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const SESSION_NAME = "ISS-8604 create-arm race";
const REPO_FULL_NAME = "acme/web";
const BRANCH_NAME = "feat/iss8604";
const PR_NUMBER = 8604;
const OBSERVED_AT = "2026-06-10T10:30:00.000Z";
const SEED_UPDATED_AT = "2026-06-10T11:00:00.000Z";
const RESYNC_UPDATED_AT = "2026-06-10T12:00:00.000Z";
const STORED_UPDATED_AT = "2026-06-11T09:00:00.000Z";
const PAYLOAD_STARTED_AT = "2026-06-10T09:45:00.000Z";
const SWEPT_ANCHOR = new Date("2026-06-01T07:00:00.000Z");
const SWEPT_AGENT_ID = "swept-agent";
const PAYLOAD_AGENT_ID = "payload-agent";
const CHUNK_REVISION = 42;
const WITHHELD_KEY = "usageExtras";
const SWEPT_WITHHELD_VALUE = { web_search_requests: 7 };
const SESSION_SLUG_PATTERN = /^SES-\d+$/;

type Fixture = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
  externalSessionId: string;
  artifactId: string;
};

function buildAgent(externalAgentId: string) {
  return {
    externalAgentId,
    name: externalAgentId,
    type: "primary",
    status: SESSION_STATUS.ACTIVE,
  };
}

async function importSession(
  externalSessionId: string,
  session: Record<string, unknown> = {}
): Promise<Fixture> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    owner.id,
    "lane-8604"
  );
  await ingestChunk(
    { organizationId, userId: owner.id, computeTargetId },
    randomUUID(),
    {
      ...buildSessionChunk({
        externalSessionId,
        name: SESSION_NAME,
        eventIds: ["evt-0"],
      }),
      updatedAt: SEED_UPDATED_AT,
      ...session,
    }
  );
  const detail = await readSessionDetail(computeTargetId, externalSessionId);
  return {
    organizationId,
    userId: owner.id,
    computeTargetId,
    externalSessionId,
    artifactId: detail.artifactId,
  };
}

function readSessionDetail(computeTargetId: string, externalSessionId: string) {
  return withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        artifactId: true,
        agents: true,
        agentCount: true,
        awaitingInputSince: true,
        pullRequests: true,
        metadata: true,
        artifact: { select: { status: true, slug: true } },
      },
    })
  );
}

function reimport(
  fixture: Fixture,
  session: Record<string, unknown>
): Promise<string[]> {
  return ingestChunk(
    {
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      computeTargetId: fixture.computeTargetId,
    },
    randomUUID(),
    session
  );
}

function sweep(artifactId: string): Promise<void> {
  return withDb(async (db) => {
    await db.artifact.delete({ where: { id: artifactId } });
  });
}

function pullRequestRef(): Record<string, unknown> {
  return {
    kind: ArtifactRefTargetKind.PullRequest,
    repositoryFullName: REPO_FULL_NAME,
    prNumber: PR_NUMBER,
    branchName: BRANCH_NAME,
    method: ArtifactRefMethod.PrCreateOutput,
    relation: ArtifactRefRelation.Created,
    observedAt: OBSERVED_AT,
  };
}

function seedRepositoryAuthority(organizationId: string): Promise<unknown> {
  return withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}`,
          fullName: REPO_FULL_NAME,
        }),
        owner: "acme",
        name: "web",
        htmlUrl: `https://github.com/${REPO_FULL_NAME}`,
      },
      select: { id: true },
    })
  );
}

function countSessionPrLinks(
  organizationId: string,
  sessionArtifactId: string
): Promise<number> {
  return withDb((db) =>
    db.artifactLink.count({
      where: {
        organizationId,
        sourceId: sessionArtifactId,
        linkType: LinkType.RelatesTo,
        ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
      },
    })
  );
}

describeIfDb("ISS-8604 session ingest create-arm race (real Postgres)", () => {
  beforeEach(() => {
    midSliceInterleave.run = null;
  });

  it("refuses to acknowledge a swept chunk sequence as a complete revision", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-8604-chunk-ack", {
        ...buildSessionChunk({
          externalSessionId: "sess-8604-chunk-ack",
          name: SESSION_NAME,
          eventIds: ["evt-0"],
          chunk: { index: 0, total: 3 },
          dataRevision: CHUNK_REVISION,
        }),
        updatedAt: SEED_UPDATED_AT,
      });
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
          chunk: { index: 1, total: 3 },
          dataRevision: CHUNK_REVISION,
        }),
        updatedAt: SEED_UPDATED_AT,
      });
      const staged = await readPersistedChunkState(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(staged).toMatchObject({
        dataRevision: null,
        pendingChunkRevision: CHUNK_REVISION,
        pendingChunkTotal: 3,
        pendingChunkReceived: 2,
      });

      midSliceInterleave.run = () => sweep(fixture.artifactId);
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-2"],
          chunk: { index: 2, total: 3 },
          dataRevision: CHUNK_REVISION,
        }),
        updatedAt: RESYNC_UPDATED_AT,
      });
      expect(midSliceInterleave.run).toBeNull();

      const persisted = await readPersistedChunkState(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(persisted).toEqual({
        eventIds: ["evt-2"],
        dataRevision: null,
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });
  });

  it("ISS-10259: a swept sequence lands only the arriving slice, and the next full delivery clears and restores the tiling", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const externalSessionId = "sess-8604-chunk-tiling";
      const fixture = await importSession(externalSessionId, {
        ...buildSessionChunk({
          externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-0"],
          chunk: { index: 0, total: 3 },
          dataRevision: CHUNK_REVISION,
          activitySegmentRows: [],
        }),
        updatedAt: SEED_UPDATED_AT,
      });
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
          chunk: { index: 1, total: 3 },
          dataRevision: CHUNK_REVISION,
          activitySegmentRows: [tilingSlice(1)],
        }),
        updatedAt: SEED_UPDATED_AT,
      });
      expect(
        await readPersistedTilingStartsMs(
          fixture.computeTargetId,
          externalSessionId
        )
      ).toEqual([SLICE_START_MS * 1]);

      midSliceInterleave.run = () => sweep(fixture.artifactId);
      const acked = await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-2"],
          chunk: { index: 2, total: 3 },
          dataRevision: CHUNK_REVISION,
          activitySegmentRows: [tilingSlice(2)],
        }),
        updatedAt: RESYNC_UPDATED_AT,
      });
      expect(midSliceInterleave.run).toBeNull();

      expect(acked).toEqual([externalSessionId]);
      expect(
        await readPersistedChunkState(
          fixture.computeTargetId,
          externalSessionId
        )
      ).toEqual({
        eventIds: ["evt-2"],
        dataRevision: null,
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
      expect(
        await readPersistedTilingStartsMs(
          fixture.computeTargetId,
          externalSessionId
        )
      ).toEqual([SLICE_START_MS * 2]);

      const repairSlices = [3, 4];
      for (const chunk of [0, 1, 2]) {
        await reimport(fixture, {
          ...buildSessionChunk({
            externalSessionId,
            name: SESSION_NAME,
            eventIds: [`evt-${chunk}`],
            chunk: { index: chunk, total: 3 },
            dataRevision: CHUNK_REVISION + 1,
            activitySegmentRows:
              chunk === 0 ? [] : [tilingSlice(repairSlices[chunk - 1])],
          }),
          updatedAt: REPAIR_UPDATED_AT,
        });
      }
      expect(
        await readPersistedTilingStartsMs(
          fixture.computeTargetId,
          externalSessionId
        )
      ).toEqual(repairSlices.map((slice) => SLICE_START_MS * slice));
      expect(
        await readPersistedChunkState(
          fixture.computeTargetId,
          externalSessionId
        )
      ).toMatchObject({
        eventIds: ["evt-0", "evt-1", "evt-2"],
        dataRevision: CHUNK_REVISION + 1,
        pendingChunkRevision: null,
      });
    });
  });

  it("gives a row created in the race its own status, anchor, roster and slug", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-8604-detail", {
        ...buildSessionChunk({
          externalSessionId: "sess-8604-detail",
          name: SESSION_NAME,
          eventIds: ["evt-0"],
        }),
        status: LEGACY_WAITING_WIRE_STATUS,
        awaitingInputSince: SWEPT_ANCHOR.toISOString(),
        agents: [buildAgent(SWEPT_AGENT_ID)],
        endedAt: SEED_UPDATED_AT,
        updatedAt: SEED_UPDATED_AT,
      });
      await withDb((db) =>
        db.artifact.update({
          where: { id: fixture.artifactId },
          data: { status: SESSION_STATUS.INACTIVE },
        })
      );

      midSliceInterleave.run = () => sweep(fixture.artifactId);
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
        }),
        status: LEGACY_WAITING_WIRE_STATUS,
        startedAt: PAYLOAD_STARTED_AT,
        agents: [buildAgent(PAYLOAD_AGENT_ID)],
        updatedAt: RESYNC_UPDATED_AT,
      });
      expect(midSliceInterleave.run).toBeNull();

      const persisted = await readSessionDetail(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(persisted.artifactId).not.toBe(fixture.artifactId);
      expect(persisted.artifact.status).toBe(SESSION_STATUS.ACTIVE);
      expect(persisted.awaitingInputSince).toEqual(
        new Date(PAYLOAD_STARTED_AT)
      );
      expect(
        (persisted.agents as { externalAgentId: string }[]).map(
          (agent) => agent.externalAgentId
        )
      ).toEqual([PAYLOAD_AGENT_ID]);
      expect(persisted.agentCount).toBe(1);
      expect(persisted.artifact.slug).toEqual(
        expect.stringMatching(SESSION_SLUG_PATTERN)
      );
    });
  });

  it("links a row created in the race to its own PRs despite a stale watermark", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-8604-pr-links");
      await seedRepositoryAuthority(fixture.organizationId);
      await withDb((db) =>
        db.sessionDetail.update({
          where: { artifactId: fixture.artifactId },
          data: { sessionUpdatedAt: new Date(STORED_UPDATED_AT) },
          select: { artifactId: true },
        })
      );

      midSliceInterleave.run = () => sweep(fixture.artifactId);
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
        }),
        updatedAt: RESYNC_UPDATED_AT,
        artifactRefs: [pullRequestRef()],
        prRefs: [
          {
            repositoryFullName: REPO_FULL_NAME,
            prNumber: PR_NUMBER,
            relationType: SessionPrRelationType.Created,
          },
        ],
        prs: [{ num: PR_NUMBER, title: `PR ${PR_NUMBER}`, status: "open" }],
      });
      expect(midSliceInterleave.run).toBeNull();

      const persisted = await readSessionDetail(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(persisted.artifactId).not.toBe(fixture.artifactId);
      expect(
        await countSessionPrLinks(fixture.organizationId, persisted.artifactId)
      ).toBe(1);
      expect(persisted.pullRequests).not.toBeNull();
    });
  });

  it("does not reinstate a swept row's withheld metadata onto the created row", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-8604-metadata", {
        ...buildSessionChunk({
          externalSessionId: "sess-8604-metadata",
          name: SESSION_NAME,
          eventIds: ["evt-0"],
        }),
        metadata: { [WITHHELD_KEY]: SWEPT_WITHHELD_VALUE, keep: "seeded" },
        updatedAt: SEED_UPDATED_AT,
      });
      const seeded = await readSessionDetail(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(seeded.metadata).toMatchObject({
        [WITHHELD_KEY]: SWEPT_WITHHELD_VALUE,
      });

      midSliceInterleave.run = () => sweep(fixture.artifactId);
      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
        }),
        metadata: { keep: "resynced" },
        metadataWithheldKeys: [WITHHELD_KEY],
        updatedAt: RESYNC_UPDATED_AT,
      });
      expect(midSliceInterleave.run).toBeNull();

      const persisted = await readSessionDetail(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(persisted.artifactId).not.toBe(fixture.artifactId);
      expect(persisted.metadata).toEqual({ keep: "resynced" });
    });
  });

  it("leaves the ordinary update arm alone when no sweep interleaves", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-8604-no-race", {
        ...buildSessionChunk({
          externalSessionId: "sess-8604-no-race",
          name: SESSION_NAME,
          eventIds: ["evt-0"],
        }),
        agents: [buildAgent(SWEPT_AGENT_ID)],
        updatedAt: SEED_UPDATED_AT,
      });

      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: SESSION_NAME,
          eventIds: ["evt-1"],
        }),
        agents: [buildAgent(PAYLOAD_AGENT_ID)],
        updatedAt: RESYNC_UPDATED_AT,
      });

      const persisted = await readSessionDetail(
        fixture.computeTargetId,
        fixture.externalSessionId
      );
      expect(persisted.artifactId).toBe(fixture.artifactId);
      expect(
        (persisted.agents as { externalAgentId: string }[]).map(
          (agent) => agent.externalAgentId
        )
      ).toEqual([SWEPT_AGENT_ID, PAYLOAD_AGENT_ID]);
      expect(persisted.agentCount).toBe(2);
    });
  });
});

const SLICE_START_MS = 1000;

const REPAIR_UPDATED_AT = "2026-06-10T13:00:00.000Z";

function tilingSlice(chunkIndex: number): Record<string, unknown> {
  const startMs = SLICE_START_MS * chunkIndex;
  return {
    phase: "implement",
    startMs,
    endMs: startMs + 999,
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version: 7,
  };
}
