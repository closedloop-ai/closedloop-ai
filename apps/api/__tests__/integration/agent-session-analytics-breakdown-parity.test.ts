import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const ROLLBACK_OPTIONS = { maxWait: 5000, timeout: 20_000 };

const REPO_ALPHA = "closedloop-ai/closedloop-ai";
const REPO_ELECTRON = "closedloop-ai/closedloop-electron";
const REPO_ARCADE = "closedloop-ai/arcade";

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T23:59:59.000Z");
const ON_WINDOW_START = WINDOW_START;
const ON_WINDOW_END = WINDOW_END;
const JUST_BEFORE_WINDOW = new Date("2026-05-31T23:59:59.000Z");
const JUST_AFTER_WINDOW = new Date("2026-07-01T00:00:00.000Z");
const IN_WINDOW = new Date("2026-06-10T09:00:00.000Z");

type SeedSessionInput = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
  projectId: string | null;
  repositoryFullName: string | null;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: string;
  errorCount: number;
  startedAt: Date;
};

async function seedSession(input: SeedSessionInput): Promise<string> {
  const externalSessionId = `iss6823-${randomUUID()}`;
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: input.userId,
        name: "ISS-6823 breakdown session",
        organizationId: input.organizationId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        status: SESSION_STATUS.INACTIVE,
        type: ArtifactType.SESSION,
        session: {
          create: {
            organization: { connect: { id: input.organizationId } },
            computeTarget: { connect: { id: input.computeTargetId } },
            errorCount: input.errorCount,
            estimatedCost: input.estimatedCost,
            externalSessionId,
            harness: "claude",
            inputTokens: input.inputTokens,
            lastActivityAt: input.startedAt,
            model: "claude-opus-4",
            outputTokens: input.outputTokens,
            repositoryFullName: input.repositoryFullName,
            sessionStartedAt: input.startedAt,
            sessionUpdatedAt: input.startedAt,
          },
        },
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

async function seedCorpus() {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const platformProjectId = await createTestProject(organizationId, user.id, {
    name: "Agent Platform",
  });
  const desktopProjectId = await createTestProject(organizationId, user.id, {
    name: "Desktop",
  });
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "iss6823-breakdown-machine",
        organizationId,
        platform: "darwin",
        userId: user.id,
      },
      select: { id: true },
    })
  );
  const base = {
    computeTargetId: computeTarget.id,
    organizationId,
    userId: user.id,
  };

  await seedSession({
    ...base,
    projectId: platformProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 100,
    outputTokens: 50,
    estimatedCost: "1.100000",
    errorCount: 1,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: platformProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 200,
    outputTokens: 60,
    estimatedCost: "2.200000",
    errorCount: 0,
    startedAt: ON_WINDOW_START,
  });
  await seedSession({
    ...base,
    projectId: desktopProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 10,
    outputTokens: 5,
    estimatedCost: "0.300000",
    errorCount: 0,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: null,
    repositoryFullName: REPO_ELECTRON,
    inputTokens: 7,
    outputTokens: 3,
    estimatedCost: "0.070000",
    errorCount: 4,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: null,
    repositoryFullName: REPO_ARCADE,
    inputTokens: 1,
    outputTokens: 1,
    estimatedCost: "0.010000",
    errorCount: 0,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: platformProjectId,
    repositoryFullName: null,
    inputTokens: 500,
    outputTokens: 400,
    estimatedCost: "0.100000",
    errorCount: 2,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: platformProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 999_999,
    outputTokens: 999_999,
    estimatedCost: "99.000000",
    errorCount: 9,
    startedAt: JUST_BEFORE_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: null,
    repositoryFullName: "",
    inputTokens: 444_444,
    outputTokens: 444_444,
    estimatedCost: "44.000000",
    errorCount: 4,
    startedAt: IN_WINDOW,
  });
  await seedSession({
    ...base,
    projectId: null,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 2,
    outputTokens: 1,
    estimatedCost: "0.020000",
    errorCount: 0,
    startedAt: ON_WINDOW_END,
  });
  await seedSession({
    ...base,
    projectId: platformProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 888_888,
    outputTokens: 888_888,
    estimatedCost: "88.000000",
    errorCount: 8,
    startedAt: JUST_AFTER_WINDOW,
  });

  const otherOrganizationId = await createTestOrganization();
  const otherUser = await createTestUser(otherOrganizationId);
  const otherProjectId = await createTestProject(
    otherOrganizationId,
    otherUser.id,
    { name: "Other Org Project" }
  );
  const otherComputeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "iss6823-other-org-machine",
        organizationId: otherOrganizationId,
        platform: "darwin",
        userId: otherUser.id,
      },
      select: { id: true },
    })
  );
  await seedSession({
    computeTargetId: otherComputeTarget.id,
    organizationId: otherOrganizationId,
    userId: otherUser.id,
    projectId: otherProjectId,
    repositoryFullName: REPO_ALPHA,
    inputTokens: 777_777,
    outputTokens: 777_777,
    estimatedCost: "77.000000",
    errorCount: 7,
    startedAt: IN_WINDOW,
  });

  return {
    organizationId,
    platformProjectId,
    desktopProjectId,
    otherProjectId,
  };
}

function analyticsInput(organizationId: string) {
  return {
    organizationId,
    filters: {
      startDate: WINDOW_START.toISOString(),
      endDate: WINDOW_END.toISOString(),
    },
  };
}

describe.skipIf(!hasDatabase)(
  "ISS-6823 analytics breakdowns against a real planner",
  () => {
    it("returns the exact repository groups, dropping the NULL group and honoring the window bound", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId } = await seedCorpus();

        const analytics = await agentSessionsService.getAnalytics(
          analyticsInput(organizationId)
        );

        expect(analytics.byRepository).toEqual([
          {
            repositoryFullName: REPO_ALPHA,
            sessionCount: 4,
            inputTokens: 312,
            outputTokens: 116,
            estimatedCost: 3.62,
            errorCount: 1,
          },
          {
            repositoryFullName: REPO_ARCADE,
            sessionCount: 1,
            inputTokens: 1,
            outputTokens: 1,
            estimatedCost: 0.01,
            errorCount: 0,
          },
          {
            repositoryFullName: REPO_ELECTRON,
            sessionCount: 1,
            inputTokens: 7,
            outputTokens: 3,
            estimatedCost: 0.07,
            errorCount: 4,
          },
        ]);
      }, ROLLBACK_OPTIONS);
    });

    it("returns the exact project groups, counting only project-parented sessions", async () => {
      await autoRollbackTransaction(async () => {
        const {
          organizationId,
          platformProjectId,
          desktopProjectId,
          otherProjectId,
        } = await seedCorpus();

        const analytics = await agentSessionsService.getAnalytics(
          analyticsInput(organizationId)
        );

        expect(analytics.byProject).toEqual([
          {
            projectId: platformProjectId,
            projectName: "Agent Platform",
            projectSlug: null,
            sessionCount: 3,
            inputTokens: 800,
            outputTokens: 510,
            estimatedCost: 3.400_000_000_000_000_4,
          },
          {
            projectId: desktopProjectId,
            projectName: "Desktop",
            projectSlug: null,
            sessionCount: 1,
            inputTokens: 10,
            outputTokens: 5,
            estimatedCost: 0.3,
          },
        ]);
        expect(analytics.byProject.map((row) => row.projectId)).not.toContain(
          otherProjectId
        );
        const projectSessions = analytics.byProject.reduce(
          (total, row) => total + row.sessionCount,
          0
        );
        const repositorySessions = analytics.byRepository.reduce(
          (total, row) => total + row.sessionCount,
          0
        );
        expect(projectSessions).toBe(4);
        expect(repositorySessions).toBe(6);
      }, ROLLBACK_OPTIONS);
    });

    it("returns empty breakdowns for a population that matches nothing, inventing no zero rows", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId } = await seedCorpus();

        const analytics = await agentSessionsService.getAnalytics({
          organizationId,
          filters: {
            startDate: "2030-01-01T00:00:00.000Z",
            endDate: "2030-01-31T00:00:00.000Z",
          },
        });

        expect(analytics.byRepository).toEqual([]);
        expect(analytics.byProject).toEqual([]);
      }, ROLLBACK_OPTIONS);
    });
  }
);
