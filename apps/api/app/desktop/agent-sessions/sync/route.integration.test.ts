import { randomUUID } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  branchRef,
  pullRequestRef,
  seedPublicRepo,
} from "@/__tests__/integration/agent-session-pr-sync-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";

const mocks = vi.hoisted(() => ({
  auth: {
    clerkUserId: "clerk-route-fragment-user",
    user: {
      id: "user-route-fragment",
      organizationId: "org-route-fragment",
    },
  },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(mocks.auth, request),
}));

import { POST } from "./route";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;
const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb(
  "POST /desktop/agent-sessions/sync numeric fidelity (FEA-2728)",
  () => {
    it("carries >2^31 token counts and >$10k cost without truncation", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const session = buildSyncedSession({
          externalSessionId: "route-numeric-fidelity-session",
          tokenUsageByModel: [
            {
              model: "claude-opus-4",
              inputTokens: 2_500_000_000,
              outputTokens: 1_000_000,
              cacheReadTokens: 3_000_000_000,
              cacheWriteTokens: 4_000_000_000,
              estimatedCostUsd: 12_345.678_901,
            },
          ],
        });

        const response = await POST(
          batchRequest(buildBatchPayload(session), computeTarget.id),
          routeContext()
        );
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body).toEqual({ success: true, data: { synced: true } });

        const detail = await readSessionTotals(
          computeTarget.id,
          session.externalSessionId
        );
        expect(detail).not.toBeNull();
        expect(detail?.inputTokens).toBe(2_500_000_000n);
        expect(detail?.cacheReadTokens).toBe(3_000_000_000n);
        expect(detail?.cacheWriteTokens).toBe(4_000_000_000n);
        expect(Number(detail?.estimatedCost)).toBe(12_345.678_901);

        const usage = await readTokenUsageRow(
          detail?.artifactId ?? "",
          "claude-opus-4"
        );
        expect(usage).not.toBeNull();
        expect(usage?.inputTokens).toBe(2_500_000_000n);
        expect(usage?.cacheReadTokens).toBe(3_000_000_000n);
        expect(usage?.cacheWriteTokens).toBe(4_000_000_000n);
        expect(Number(usage?.estimatedCost)).toBe(12_345.678_901);
      });
    });
  }
);

describeIfDb(
  "POST /desktop/agent-sessions/sync legacy field tolerance (FEA-2728)",
  () => {
    it("ingests old-desktop payloads carrying removed issues / attribution.issueId", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const session = buildSyncedSession({
          externalSessionId: "route-legacy-issue-fields-session",
        });
        const legacyBody = {
          schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
          batchId: "d4b6b0a2-6a3e-4f9c-8b1d-2c3e4f5a6b7d",
          syncMode: AgentSessionSyncMode.Incremental,
          sessionCount: 1,
          sessions: [
            {
              ...session,
              issues: ["FEA-9999"],
              attribution: {
                issueId: "FEA-9999",
                repositoryFullName: "acme/legacy",
              },
            },
          ],
        };

        const response = await POST(
          new NextRequest(
            `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${computeTarget.id}`,
            { body: JSON.stringify(legacyBody), method: "POST" }
          ),
          routeContext()
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          success: true,
          data: { synced: true },
        });

        const detail = await readSessionRepository(
          computeTarget.id,
          session.externalSessionId
        );
        expect(detail?.repositoryFullName).toBe("acme/legacy");
      });
    });
  }
);

describeIfDb(
  "POST /desktop/agent-sessions/sync org isolation (FEA-2734 FR11)",
  () => {
    it("rejects a sync that targets another org's compute target and never cross-writes", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const orgA = await createTestOrganization();
        const userA = await createTestUser(orgA, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: userA.id, organizationId: orgA };
        const targetA = await createComputeTarget(orgA, userA.id);

        const orgB = await createTestOrganization();
        const userB = await createTestUser(orgB);
        const targetB = await createComputeTarget(orgB, userB.id);

        const session = buildSyncedSession({
          externalSessionId: "fr11-cross-write-session",
        });

        const forgedResponse = await POST(
          batchRequest(buildBatchPayload(session), targetB.id),
          routeContext()
        );
        expect(forgedResponse.status).toBe(403);

        await expect(
          findSessionArtifact(targetB.id, session.externalSessionId)
        ).resolves.toBeNull();
        await expect(countOrgSessions(orgB)).resolves.toBe(0);

        const okResponse = await POST(
          batchRequest(buildBatchPayload(session), targetA.id),
          routeContext()
        );
        expect(okResponse.status).toBe(200);
        const owner = await findSessionArtifactOrg(
          targetA.id,
          session.externalSessionId
        );
        expect(owner).toBe(orgA);
        await expect(countOrgSessions(orgB)).resolves.toBe(0);
      });
    });
  }
);

describeIfDb(
  "POST /desktop/agent-sessions/sync PR-detail cross-branch collision (FEA-3917)",
  () => {
    it("returns 200 (not 500) when the same PR is synced under a second branch artifact", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );
        const repo = "acme/route-widgets";
        await seedPublicRepo(organizationId, repo);

        const first = await POST(
          batchRequest(
            buildBatchPayload(
              buildSyncedSession({
                externalSessionId: "fea3917-route-a",
                artifactRefs: [
                  branchRef(repo, "feature/a"),
                  pullRequestRef({
                    repositoryFullName: repo,
                    prNumber: 321,
                    branchName: "feature/a",
                    state: GitHubPRState.Open,
                  }),
                ],
              })
            ),
            computeTarget.id
          ),
          routeContext()
        );
        expect(first.status).toBe(200);

        const second = await POST(
          new NextRequest(
            `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${computeTarget.id}`,
            {
              method: "POST",
              body: JSON.stringify({
                ...buildBatchPayload(
                  buildSyncedSession({
                    externalSessionId: "fea3917-route-b",
                    artifactRefs: [
                      branchRef(repo, "feature/b"),
                      pullRequestRef({
                        repositoryFullName: repo,
                        prNumber: 321,
                        branchName: "feature/b",
                        state: GitHubPRState.Open,
                      }),
                    ],
                  })
                ),
                batchId: randomUUID(),
              }),
            }
          ),
          routeContext()
        );
        expect(second.status).toBe(200);
        expect(await second.json()).toEqual({
          success: true,
          data: { synced: true },
        });

        const rowCount = await withDb((db) =>
          db.pullRequestDetail.count({
            where: {
              organizationId,
              repositoryFullName: normalizeRepoFullName(repo),
              number: 321,
            },
          })
        );
        expect(rowCount).toBe(1);
      });
    });
  }
);

describeIfDb(
  "POST /desktop/agent-sessions/sync authoritative cost (ISS-7229)",
  () => {
    it("persists a desktop-reported cost onto SessionDetail", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const session = buildSyncedSession({
          externalSessionId: "route-authoritative-cost-session",
          authoritativeCostUsd: 12.345_678,
        });

        const response = await POST(
          batchRequest(buildBatchPayload(session), computeTarget.id),
          routeContext()
        );
        expect(response.status).toBe(200);

        const detail = await readAuthoritativeCost(
          computeTarget.id,
          session.externalSessionId
        );
        expect(Number(detail?.authoritativeCostUsd)).toBe(12.345_678);
      });
    });

    it("persists a reported ZERO, which is a measurement and not an absence", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const session = buildSyncedSession({
          externalSessionId: "route-authoritative-zero-session",
          authoritativeCostUsd: 0,
        });

        await POST(
          batchRequest(buildBatchPayload(session), computeTarget.id),
          routeContext()
        );

        const detail = await readAuthoritativeCost(
          computeTarget.id,
          session.externalSessionId
        );
        expect(detail).not.toBeNull();
        expect(detail?.authoritativeCostUsd).not.toBeNull();
        expect(Number(detail?.authoritativeCostUsd)).toBe(0);
      });
    });

    it("leaves a stored figure standing when a later sync omits the field", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const externalSessionId = "route-authoritative-omitted-session";
        await POST(
          batchRequest(
            buildBatchPayload(
              buildSyncedSession({
                externalSessionId,
                authoritativeCostUsd: 7.5,
              })
            ),
            computeTarget.id
          ),
          routeContext()
        );

        const SECOND_SYNC_UPDATED_AT = "2026-06-10T12:00:00.000Z";
        const second = await POST(
          batchRequest(
            buildBatchPayload(
              buildSyncedSession({
                externalSessionId,
                updatedAt: SECOND_SYNC_UPDATED_AT,
              })
            ),
            computeTarget.id
          ),
          routeContext()
        );

        const detail = await readAuthoritativeCost(
          computeTarget.id,
          externalSessionId
        );
        expect(second.status).toBe(200);
        expect(detail?.sessionUpdatedAt?.toISOString()).toBe(
          SECOND_SYNC_UPDATED_AT
        );
        expect(Number(detail?.authoritativeCostUsd)).toBe(7.5);
      });
    });

    it("lands the other sessions in a batch beside one whose cost cannot be stored", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const oversized = buildSyncedSession({
          externalSessionId: "route-authoritative-oversized-session",
          authoritativeCostUsd: 1e9,
        });
        const healthy = buildSyncedSession({
          externalSessionId: "route-authoritative-healthy-session",
          authoritativeCostUsd: 3.25,
        });

        const response = await POST(
          batchRequest(
            {
              schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
              batchId: "d4b6b0a2-6a3e-4f9c-8b1d-2c3e4f5a6b7e",
              syncMode: AgentSessionSyncMode.Incremental,
              sessionCount: 2,
              sessions: [oversized, healthy],
            },
            computeTarget.id
          ),
          routeContext()
        );

        expect(response.status).toBe(200);

        const healthyRow = await readAuthoritativeCost(
          computeTarget.id,
          healthy.externalSessionId
        );
        expect(Number(healthyRow?.authoritativeCostUsd)).toBe(3.25);

        const oversizedRow = await readAuthoritativeCost(
          computeTarget.id,
          oversized.externalSessionId
        );
        expect(oversizedRow).not.toBeNull();
        expect(oversizedRow?.authoritativeCostUsd).toBeNull();
      });
    });

    it("stores a figure at the column's rounding edge, exactly as the guard admitted it", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          clerkId: mocks.auth.clerkUserId,
        });
        mocks.auth.user = { id: user.id, organizationId };
        const computeTarget = await createComputeTarget(
          organizationId,
          user.id
        );

        const session = buildSyncedSession({
          externalSessionId: "route-authoritative-edge-session",
          authoritativeCostUsd: 99_999_999.999_999_5,
        });

        const response = await POST(
          batchRequest(buildBatchPayload(session), computeTarget.id),
          routeContext()
        );

        expect(response.status).toBe(200);
        const detail = await readAuthoritativeCost(
          computeTarget.id,
          session.externalSessionId
        );
        expect(detail?.authoritativeCostUsd?.toString()).toBe(
          "99999999.999999"
        );
      });
    });
  }
);

function countOrgSessions(organizationId: string) {
  return withDb((db) =>
    db.sessionDetail.count({
      where: { artifact: { is: { organizationId } } },
    })
  );
}

function findSessionArtifact(
  computeTargetId: string,
  externalSessionId: string
) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
}

function findSessionArtifactOrg(
  computeTargetId: string,
  externalSessionId: string
) {
  return withDb(async (db) => {
    const row = await db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifact: { select: { organizationId: true } } },
    });
    return row?.artifact.organizationId ?? null;
  });
}

function batchRequest(
  body: DesktopAgentSessionsPayload,
  computeTargetId: string
): NextRequest {
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${computeTargetId}`,
    {
      body: JSON.stringify(body),
      method: "POST",
    }
  );
}

function buildBatchPayload(
  session: SyncedAgentSession
): DesktopAgentSessionsPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "d4b6b0a2-6a3e-4f9c-8b1d-2c3e4f5a6b7c",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
}

function readSessionRepository(
  computeTargetId: string,
  externalSessionId: string
) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { repositoryFullName: true },
    })
  );
}

function readSessionTotals(computeTargetId: string, externalSessionId: string) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: {
        artifactId: true,
        inputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        estimatedCost: true,
      },
    })
  );
}

function readTokenUsageRow(agentSessionId: string, model: string) {
  return withDb((db) =>
    db.agentSessionTokenUsage.findUnique({
      where: { agentSessionId_model: { agentSessionId, model } },
      select: {
        inputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        estimatedCost: true,
      },
    })
  );
}

function routeContext(): { params: Promise<Record<string, string>> } {
  return { params: Promise.resolve({}) };
}

function createComputeTarget(organizationId: string, userId: string) {
  return withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "route-fragment-machine",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
}

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "route-session",
    status: "active",
    harness: "codex",
    cwd: "/tmp/route-fragment",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function readAuthoritativeCost(
  computeTargetId: string,
  externalSessionId: string
) {
  return withDb((db) =>
    db.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { authoritativeCostUsd: true, sessionUpdatedAt: true },
    })
  );
}
