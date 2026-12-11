import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { LinkType } from "@repo/api/src/types/artifact";
import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { GitHubInstallationStatus, Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  installBranchIngestDb,
  syncBranchRefs,
} from "@/__tests__/support/agent-sessions/branch-ingest.test-harness";
import {
  decodePrLinkRows,
  prLinkUpserts,
} from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import {
  buildDefaultAgentSessionEventMocks,
  buildDefaultAgentSessionMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  persistedSessionDetail,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import { agentSessionsService } from "../../service";
import { SessionSyncMetric } from "../session-sync-metrics";

vi.mock("@/app/branches/branch-detail-signal", () => ({
  emitBranchDetailChanged: vi.fn(),
  emitBranchDetailsChanged: vi.fn(),
}));

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("agentSessionsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes session_pr artifact links on present-empty prRefs replay", async () => {
    const artifactLinkFindMany = vi
      .fn()
      .mockImplementation((args: { select?: { metadata?: boolean } }) =>
        Promise.resolve(
          args.select?.metadata
            ? []
            : [{ id: "stale-link-1", targetId: "stale-branch-1" }]
        )
      );
    const executeRaw = vi.fn().mockResolvedValue(1);
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks(),
      artifactLink: { findMany: artifactLinkFindMany },
      $executeRaw: executeRaw,
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "0196f2df-5b7d-7e72-9e4c-8d8af9fba002",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [buildSyncedSession({ prRefs: [] })],
      }
    );

    expect(artifactLinkFindMany).toHaveBeenCalledWith({
      select: { id: true, targetId: true },
      where: {
        organizationId: "org-1",
        sourceId: "persisted-session-1",
        linkType: LinkType.RelatesTo,
        ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
        AND: [
          {
            OR: [
              { metadata: { path: ["branchLinked"], equals: Prisma.AnyNull } },
              { NOT: { metadata: { path: ["branchLinked"], equals: true } } },
            ],
          },
        ],
      },
    });
    const [deleteStrings, , deletedIds] = executeRaw.mock.calls.find(
      ([strings]) =>
        Array.isArray(strings) &&
        strings.join("").includes("DELETE FROM artifact_links")
    ) ?? [[], undefined, undefined];
    expect(deleteStrings.join("")).toContain("id = ANY(");
    expect(deletedIds).toEqual(["stale-link-1"]);
  });
  it("merges branch evidence onto an existing session_pr link without losing PR markers (merge-into-one-edge)", async () => {
    const m = installBranchIngestDb({
      branches: [
        {
          artifactId: "branch-x",
          repositoryId: "repo-1",
          branchName: "feat/x",
        },
      ],
      existingLink: {
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          relationTypes: [SessionPrRelationType.Created],
          repositoryFullName: "acme/web",
          prNumber: 7,
          confidence: 1,
          source: "DETERMINISTIC",
        },
      },
    });

    await syncBranchRefs([
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: "acme/web",
        branchName: "feat/x",
        method: "git_command",
        relation: ArtifactRefRelation.Created,
        observedAt: "2026-05-20T17:03:00.000Z",
      },
    ]);

    expect(m.linkRow).toHaveBeenCalledTimes(1);
    const metadata = m.linkRow.mock.calls[0][0].metadata;
    expect(metadata.linkKind).toBe(SessionArtifactLinkKind.SessionPr);
    expect(metadata.linkKinds).toEqual([
      SessionArtifactLinkKind.SessionBranch,
      SessionArtifactLinkKind.SessionPr,
    ]);
    expect(metadata.relationTypes).toEqual([SessionPrRelationType.Created]);
    expect(metadata.prNumber).toBe(7);
    expect(metadata.method).toBe("git_command");
    expect(metadata.relation).toBe(ArtifactRefRelation.Created);
    expect(metadata.branchLinked).toBe(true);
  });
  it("persists every same-branch PR identity with per-PR relation types", async () => {
    const artifactLinkFindMany = vi.fn().mockResolvedValue([]);
    const executeRaw = vi.fn().mockResolvedValue(1);
    const pullRequestDetailFindMany = vi.fn().mockResolvedValue([
      {
        id: "prd-1",
        repositoryId: "repo-1",
        number: 42,
        branchArtifactId: "branch-artifact-1",
        isCurrent: false,
      },
      {
        id: "prd-2",
        repositoryId: "repo-1",
        number: 43,
        branchArtifactId: "branch-artifact-1",
        isCurrent: true,
      },
      {
        id: "prd-incidental",
        repositoryId: "repo-1",
        number: 44,
        branchArtifactId: "branch-artifact-1",
        isCurrent: true,
      },
    ]);
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks(),
      artifactLink: {
        findMany: artifactLinkFindMany,
      },
      $executeRaw: executeRaw,
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({ id: "install-1" }),
      },
      gitHubInstallationRepository: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "repo-1", fullName: "closedloop-ai/closedloop-ai" },
          ]),
      },
      pullRequestDetail: {
        findMany: pullRequestDetailFindMany,
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "agg-test-batch",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            prRefs: [
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 42,
                relationType: SessionPrRelationType.Created,
                branchLifecycleEvents: [
                  {
                    kind: BranchLifecycleBoundaryKind.PrRaised,
                    observedAt: "2026-05-20T17:01:00.000Z",
                    evidenceId: "desktop-artifact-link:pr-create",
                  },
                ],
              },
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 42,
                relationType: SessionPrRelationType.Referenced,
              },
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 43,
                relationType: SessionPrRelationType.Reviewed,
              },
            ],
          }),
        ],
      }
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    expect(pullRequestDetailFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          lastVerifiedAt: { not: null },
          OR: [
            { repositoryId: "repo-1", number: 42 },
            { repositoryId: "repo-1", number: 43 },
          ],
        },
        select: expect.objectContaining({
          id: true,
          repositoryId: true,
          number: true,
          branchArtifactId: true,
        }),
      })
    );
    expect(pullRequestDetailFindMany.mock.invocationCallOrder[0]).toBeLessThan(
      executeRaw.mock.invocationCallOrder[
        executeRaw.mock.calls.findIndex(
          (call) => decodePrLinkRows(call).length > 0
        )
      ] ?? Number.POSITIVE_INFINITY
    );
    const upsertArg = prLinkUpserts(executeRaw)[0];
    expect(upsertArg.create).toMatchObject({
      sourceId: "persisted-session-1",
      targetId: "branch-artifact-1",
      linkType: LinkType.RelatesTo,
      metadata: expect.objectContaining({
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [
          SessionArtifactLinkKind.SessionBranch,
          SessionArtifactLinkKind.SessionPrSet,
        ],
        relationTypes: [
          SessionPrRelationType.Created,
          SessionPrRelationType.Referenced,
          SessionPrRelationType.Reviewed,
        ],
        branchLifecycleEvents: [
          {
            kind: BranchLifecycleBoundaryKind.PrRaised,
            observedAt: "2026-05-20T17:01:00.000Z",
            evidenceId: "desktop-artifact-link:pr-create",
          },
        ],
        prRefs: [
          {
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 42,
            relationTypes: [
              SessionPrRelationType.Created,
              SessionPrRelationType.Referenced,
            ],
          },
          {
            repositoryFullName: "closedloop-ai/closedloop-ai",
            prNumber: 43,
            relationTypes: [SessionPrRelationType.Reviewed],
          },
        ],
      }),
    });
    expect(upsertArg.create.metadata).not.toHaveProperty("repositoryFullName");
    expect(upsertArg.create.metadata).not.toHaveProperty("prNumber");
    expect(upsertArg.create.metadata.prRefs).not.toContainEqual(
      expect.objectContaining({ prNumber: 44 })
    );
    const prDeleteCall = artifactLinkFindMany.mock.calls.find(
      (call: unknown[]) => {
        const arg = call[0] as {
          where: { OR?: unknown[] };
          select?: { metadata?: boolean };
        };
        return arg.where.OR !== undefined && !arg.select?.metadata;
      }
    );
    expect(prDeleteCall).toBeDefined();
    const prDeleteArgs = prDeleteCall?.[0];
    expect(prDeleteArgs).toBeDefined();
    expect((prDeleteArgs as { where: { AND?: unknown } }).where.AND).toEqual([
      {
        OR: [
          { metadata: { path: ["branchLinked"], equals: Prisma.AnyNull } },
          { NOT: { metadata: { path: ["branchLinked"], equals: true } } },
        ],
      },
    ]);
  });
  it("PR metadata updates preserve existing branch lifecycle metadata on merged edges", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const existingMetadata = {
      linkKind: SessionArtifactLinkKind.SessionPr,
      linkKinds: [
        SessionArtifactLinkKind.SessionBranch,
        SessionArtifactLinkKind.SessionPr,
      ],
      branchLinked: true,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
      branchName: "feat/x",
      branchRepositoryFullName: "closedloop-ai/closedloop-ai",
      branchLifecycleEvents: [
        {
          kind: BranchLifecycleBoundaryKind.PrRaised,
          observedAt: "2026-05-20T17:01:00.000Z",
          evidenceId: "desktop-artifact-link:pr-create",
        },
      ],
    };
    const queryRaw = vi
      .fn()
      .mockImplementation((strings: unknown) =>
        Promise.resolve(
          Array.isArray(strings) &&
            strings.join("").includes("FROM artifact_links")
            ? [{ targetId: "branch-artifact-1", metadata: existingMetadata }]
            : []
        )
      );
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks(),
      artifactLink: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({ id: "install-1" }),
      },
      gitHubInstallationRepository: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: "repo-1", fullName: "closedloop-ai/closedloop-ai" },
          ]),
      },
      pullRequestDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "prd-1",
            repositoryId: "repo-1",
            number: 42,
            branchArtifactId: "branch-artifact-1",
          },
        ]),
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "preserve-branch-metadata",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            prRefs: [
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 42,
                relationType: SessionPrRelationType.Reviewed,
                branchLifecycleEvents: [
                  {
                    kind: BranchLifecycleBoundaryKind.ReviewFeedback,
                    observedAt: "2026-05-20T17:03:00.000Z",
                    evidenceId: "desktop-artifact-link:review",
                  },
                ],
              },
            ],
          }),
        ],
      }
    );

    const metadata = prLinkUpserts(executeRaw)[0].create.metadata;
    expect(metadata.branchLinked).toBe(true);
    expect(metadata.method).toBe("git_push");
    expect(metadata.relation).toBe(ArtifactRefRelation.Created);
    expect(metadata.linkKinds).toEqual([
      SessionArtifactLinkKind.SessionBranch,
      SessionArtifactLinkKind.SessionPr,
    ]);
    expect(metadata.branchLifecycleEvents).toEqual([
      {
        kind: BranchLifecycleBoundaryKind.PrRaised,
        observedAt: "2026-05-20T17:01:00.000Z",
        evidenceId: "desktop-artifact-link:pr-create",
      },
      {
        kind: BranchLifecycleBoundaryKind.ReviewFeedback,
        observedAt: "2026-05-20T17:03:00.000Z",
        evidenceId: "desktop-artifact-link:review",
      },
    ]);
  });
  it("ignores forged prUrl when resolving canonical prRefs identity", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const repoFindMany = vi.fn().mockResolvedValue([
      {
        id: "repo-canonical",
        fullName: "closedloop-ai/closedloop-ai",
      },
    ]);
    const pullRequestDetailFindMany = vi.fn().mockResolvedValue([
      {
        id: "prd-canonical",
        repositoryId: "repo-canonical",
        number: 42,
        branchArtifactId: "branch-artifact-canonical",
      },
    ]);
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks(),
      artifactLink: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $executeRaw: executeRaw,
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue({ id: "install-1" }),
      },
      gitHubInstallationRepository: {
        findMany: repoFindMany,
      },
      pullRequestDetail: {
        findMany: pullRequestDetailFindMany,
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "url-authority-test-batch",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            prRefs: [
              {
                repositoryFullName: "closedloop-ai/closedloop-ai",
                prNumber: 42,
                prUrl: "https://github.com/forged-org/forged-repo/pull/999",
                relationType: SessionPrRelationType.Created,
              },
            ],
          }),
        ],
      }
    );

    expect(repoFindMany).toHaveBeenCalledWith({
      where: {
        fullName: { in: ["closedloop-ai/closedloop-ai"] },
        removedAt: null,
        installation: {
          organizationId: "org-1",
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true, fullName: true },
    });
    expect(pullRequestDetailFindMany).toHaveBeenCalledTimes(1);
    expect(pullRequestDetailFindMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          lastVerifiedAt: { not: null },
          OR: [{ repositoryId: "repo-canonical", number: 42 }],
        },
        select: expect.objectContaining({
          id: true,
          repositoryId: true,
          number: true,
          branchArtifactId: true,
        }),
      })
    );
    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArg = prLinkUpserts(executeRaw)[0];
    expect(upsertArg.create).toMatchObject({
      sourceId: "persisted-session-1",
      targetId: "branch-artifact-canonical",
      linkType: LinkType.RelatesTo,
      metadata: expect.objectContaining({
        linkKind: "session_pr",
        relationTypes: [SessionPrRelationType.Created],
        repositoryFullName: "closedloop-ai/closedloop-ai",
        prNumber: 42,
      }),
    });
    expect(upsertArg.create.metadata).not.toHaveProperty("prUrl");
  });
  it("stores unresolvable prRefs in session metadata._unresolvedPrRefs", async () => {
    const sessionUpdate = vi.fn().mockResolvedValue({});
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks({
        update: sessionUpdate,
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ metadata: null }),
      }),
      artifactLink: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "unresolved-test-batch",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            prRefs: [
              {
                repositoryFullName: "unknown-org/unknown-repo",
                prNumber: 99,
                relationType: SessionPrRelationType.Created,
              },
            ],
          }),
        ],
      }
    );

    const metadataUpdate = sessionUpdate.mock.calls.find((call: unknown[]) => {
      const data = (call[0] as { data: Record<string, unknown> }).data;
      return data.metadata !== undefined;
    });
    expect(metadataUpdate).toBeDefined();
    const metadata = (
      metadataUpdate![0] as { data: { metadata: Record<string, unknown> } }
    ).data.metadata;
    expect(metadata._unresolvedPrRefs).toEqual([
      { repositoryFullName: "unknown-org/unknown-repo", prNumber: 99 },
    ]);
  });
});

describe("agentSessionsService — PR blob and session_pr links share one gate (ISS-4946)", () => {
  const STALE_STORED_UPDATED_AT = new Date("2026-05-20T17:10:00.000Z");
  const FRESHER_STORED_UPDATED_AT = new Date("2026-05-20T17:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function installPrLaneDb(storedUpdatedAt: Date) {
    const artifactLinkFindMany = vi.fn().mockResolvedValue([]);
    const sessionDetailUpsert = vi
      .fn()
      .mockResolvedValue(persistedSessionDetail("persisted-session-1"));
    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks({
        findUnique: vi.fn().mockResolvedValue({
          artifactId: "persisted-session-1",
          agents: [],
          dataRevision: null,
          pendingChunkRevision: null,
          pendingChunkTotal: null,
          pendingChunkReceived: null,
          sessionStartedAt: SESSION_STARTED_AT,
          sessionUpdatedAt: storedUpdatedAt,
          sessionEndedAt: null,
          artifact: { status: SESSION_STATUS.ACTIVE },
        }),
        upsert: sessionDetailUpsert,
      }),
      artifactLink: {
        findMany: artifactLinkFindMany,
        upsert: vi.fn().mockResolvedValue({}),
      },
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      gitHubInstallation: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    });
    return { artifactLinkFindMany, sessionDetailUpsert };
  }

  function syncSession(overrides: Partial<SyncedAgentSession>) {
    return agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "0196f2df-5b7d-7e72-9e4c-8d8af9fba003",
        syncMode: AgentSessionSyncMode.Incremental,
        sessionCount: 1,
        sessions: [buildSyncedSession(overrides)],
      }
    );
  }

  function countSessionPrDeletes(findMany: Mock): number {
    return findMany.mock.calls.filter((call: unknown[]) => {
      const arg = call[0] as
        | {
            where?: {
              OR?: Array<{ metadata?: { equals?: string } }>;
            };
            select?: { metadata?: boolean };
          }
        | undefined;
      return (
        !arg?.select?.metadata &&
        arg?.where?.OR?.some(
          (clause) =>
            clause.metadata?.equals === SessionArtifactLinkKind.SessionPr
        )
      );
    }).length;
  }

  function updateArm(upsert: Mock): Record<string, unknown> {
    return (upsert.mock.calls[0][0] as { update: Record<string, unknown> })
      .update;
  }

  it("skips BOTH lanes on a stale redelivery", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } = installPrLaneDb(
      STALE_STORED_UPDATED_AT
    );

    await syncSession({ prRefs: [] });

    expect(Object.hasOwn(updateArm(sessionDetailUpsert), "pullRequests")).toBe(
      false
    );
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(0);
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.PrStatePreservedOnTie,
      })
    );
  });

  it("skips BOTH lanes for an equal-watermark snapshot carrying no PR evidence", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } =
      installPrLaneDb(SESSION_UPDATED_AT);

    await syncSession({ prRefs: [] });

    expect(Object.hasOwn(updateArm(sessionDetailUpsert), "pullRequests")).toBe(
      false
    );
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(0);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.PrStatePreservedOnTie,
      })
    );
  });

  it("does not report a tie-preserve when the snapshot carries neither PR shape", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } =
      installPrLaneDb(SESSION_UPDATED_AT);

    await syncSession({});

    expect(Object.hasOwn(updateArm(sessionDetailUpsert), "pullRequests")).toBe(
      false
    );
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(0);
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.PrStatePreservedOnTie,
      })
    );
  });

  it("runs BOTH lanes for an equal-watermark snapshot that carries PR evidence", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } =
      installPrLaneDb(SESSION_UPDATED_AT);

    await syncSession({
      prs: [{ num: 7, title: "PR #7", status: "merged" }],
      prRefs: [
        {
          repositoryFullName: "acme/web",
          prNumber: 7,
          relationType: SessionPrRelationType.Created,
        },
      ],
    });

    expect(updateArm(sessionDetailUpsert).pullRequests).toEqual([
      { num: 7, title: "PR #7", status: "merged" },
    ]);
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(1);
  });

  it("runs BOTH lanes when the stored watermark is implausibly future (poisoned-clock repair)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-20T17:30:00.000Z"));
    try {
      const { artifactLinkFindMany, sessionDetailUpsert } = installPrLaneDb(
        new Date("2031-05-20T17:00:00.000Z")
      );

      await syncSession({
        prs: [{ num: 7, title: "PR #7", status: "merged" }],
        prRefs: [
          {
            repositoryFullName: "acme/web",
            prNumber: 7,
            relationType: SessionPrRelationType.Created,
          },
        ],
      });

      expect(updateArm(sessionDetailUpsert).pullRequests).toEqual([
        { num: 7, title: "PR #7", status: "merged" },
      ]);
      expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(1);
      expect(updateArm(sessionDetailUpsert).sessionUpdatedAt).toEqual(
        SESSION_UPDATED_AT
      );
      expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
        expect.objectContaining({
          metric: SessionSyncMetric.PoisonedWatermarkRepaired,
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs BOTH lanes for a strictly fresher retraction so the clear still lands", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } = installPrLaneDb(
      FRESHER_STORED_UPDATED_AT
    );

    await syncSession({ prRefs: [] });

    expect(updateArm(sessionDetailUpsert).pullRequests).toBe(Prisma.DbNull);
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(1);
  });

  it("does not let the blob's evidence open the link lane at an equal watermark", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } =
      installPrLaneDb(SESSION_UPDATED_AT);

    await syncSession({
      prs: [{ num: 7, title: "PR #7", status: "merged" }],
      prRefs: [],
    });

    expect(updateArm(sessionDetailUpsert).pullRequests).toEqual([
      { num: 7, title: "PR #7", status: "merged" },
    ]);
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(0);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.PrStatePreservedOnTie,
      })
    );
  });

  it("does not let the link lane's evidence open the blob at an equal watermark", async () => {
    const { artifactLinkFindMany, sessionDetailUpsert } =
      installPrLaneDb(SESSION_UPDATED_AT);

    await syncSession({
      prRefs: [
        {
          repositoryFullName: "acme/web",
          prNumber: 7,
          relationType: SessionPrRelationType.Created,
        },
      ],
    });

    expect(Object.hasOwn(updateArm(sessionDetailUpsert), "pullRequests")).toBe(
      false
    );
    expect(countSessionPrDeletes(artifactLinkFindMany)).toBe(1);
  });
});
