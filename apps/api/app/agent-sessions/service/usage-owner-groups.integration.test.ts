import { randomUUID } from "node:crypto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { toNumber } from "@/lib/prisma-number";
import { compileSessionSummaryCohorts } from "./session-summary-cohort";
import { readUsageGroupsByAssignee } from "./usage-owner-groups";
import { buildUsageSummary } from "./usage-summary";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = "2026-09-03T00:00:00.000Z";
const WINDOW_END = "2026-10-02T23:59:59.999Z";
const IN_WINDOW = new Date("2026-09-20T09:00:00.000Z");
const HISTORY = new Date("2026-03-10T09:00:00.000Z");

describeIfDb("usage summary Owner breakdown (ISS-11895)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sums each owner's in-window sessions and nothing else", async () => {
    await autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      const [ada, grace] = fixture.ownerIds;
      await seedSession(fixture, { at: IN_WINDOW, cost: 2, owner: ada });
      await seedSession(fixture, { at: IN_WINDOW, cost: 3, owner: ada });
      await seedSession(fixture, { at: IN_WINDOW, cost: 7, owner: grace });
      await seedSession(fixture, { at: IN_WINDOW, cost: 11, owner: null });
      await seedSession(fixture, { at: HISTORY, cost: 13, owner: ada });
      await seedDocument(fixture.organizationId, grace);
      const foreign = await seedFixture();
      await seedSession(foreign, {
        at: IN_WINDOW,
        cost: 17,
        owner: foreign.ownerIds[0],
      });

      const summary = await buildUsageSummary(usageInput(fixture));

      expect(
        summary.byUser.map((owner) => [
          owner.userId,
          owner.sessionCount,
          owner.estimatedCost,
          owner.inputTokens,
        ])
      ).toEqual([
        [ada, 2, 5, 200],
        [grace, 1, 7, 100],
      ]);
      expect(await perAssigneeAggregates(fixture)).toEqual(
        Object.fromEntries(
          summary.byUser.map((owner) => [
            owner.userId,
            {
              sessionCount: owner.sessionCount,
              inputTokens: owner.inputTokens,
              outputTokens: owner.outputTokens,
              cacheReadTokens: owner.cacheReadTokens,
              cacheWriteTokens: owner.cacheWriteTokens,
              estimatedCost: owner.estimatedCost,
            },
          ])
        )
      );
    });
  });

  it("reads the breakdown in one statement however many owners there are", async () => {
    await autoRollbackTransaction(async () => {
      const oneOwner = await seedFixture(1);
      await seedSession(oneOwner, {
        at: IN_WINDOW,
        cost: 1,
        owner: oneOwner.ownerIds[0],
      });
      const sixOwners = await seedFixture(6);
      for (const owner of sixOwners.ownerIds) {
        await seedSession(sixOwners, { at: IN_WINDOW, cost: 1, owner });
      }
      await seedSession(sixOwners, { at: IN_WINDOW, cost: 1, owner: null });

      const one = await ownerBreakdownStatements(oneOwner);
      const six = await ownerBreakdownStatements(sixOwners);

      expect(one.groups).toHaveLength(1);
      expect(six.groups).toHaveLength(6);
      expect(one.statements).toBe(1);
      expect(six.statements).toBe(one.statements);
    });
  });
});

type Fixture = {
  organizationId: string;
  computeTargetId: string;
  ownerIds: string[];
};

async function seedFixture(owners = 2): Promise<Fixture> {
  const organizationId = await createTestOrganization();
  const ownerIds: string[] = [];
  for (let index = 0; index < owners; index++) {
    ownerIds.push((await createTestUser(organizationId)).id);
  }
  const { id: computeTargetId } = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: ownerIds[0],
        machineName: "m",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return { organizationId, computeTargetId, ownerIds };
}

async function seedSession(
  fixture: Fixture,
  session: { at: Date; cost: number; owner: string | null }
): Promise<void> {
  const { organizationId, computeTargetId } = fixture;
  await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.SESSION,
        name: `session-${randomUUID().slice(0, 8)}`,
        status: SESSION_STATUS.ACTIVE,
        assigneeId: session.owner,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: artifact.id,
        computeTargetId,
        externalSessionId: `ext-${artifact.id}`,
        harness: "claude",
        sessionStartedAt: session.at,
        sessionUpdatedAt: session.at,
        lastActivityAt: session.at,
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 1,
        cacheWriteTokens: 1,
        estimatedCost: session.cost,
        billingMode: "api",
        dataRevision: 1,
      },
      select: { artifactId: true },
    });
  });
}

async function seedDocument(
  organizationId: string,
  assigneeId: string
): Promise<void> {
  await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.DOCUMENT,
        status: DocumentStatus.Draft,
        name: `doc-${randomUUID().slice(0, 8)}`,
        assigneeId,
      },
      select: { id: true },
    })
  );
}

function usageInput(fixture: Fixture) {
  return {
    organizationId: fixture.organizationId,
    filters: { startDate: WINDOW_START, endDate: WINDOW_END },
  };
}

async function perAssigneeAggregates(fixture: Fixture) {
  const entries = await Promise.all(
    fixture.ownerIds.map(async (assigneeId) => {
      const sums = await withDb((db) =>
        db.sessionDetail.aggregate({
          where: {
            organizationId: fixture.organizationId,
            lastActivityAt: {
              gte: new Date(WINDOW_START),
              lte: new Date(WINDOW_END),
            },
            artifact: { is: { assigneeId } },
          },
          _count: { _all: true },
          _sum: {
            inputTokens: true,
            outputTokens: true,
            cacheReadTokens: true,
            cacheWriteTokens: true,
            estimatedCost: true,
          },
        })
      );
      return [
        assigneeId,
        {
          sessionCount: sums._count._all,
          inputTokens: toNumber(sums._sum.inputTokens),
          outputTokens: toNumber(sums._sum.outputTokens),
          cacheReadTokens: toNumber(sums._sum.cacheReadTokens),
          cacheWriteTokens: toNumber(sums._sum.cacheWriteTokens),
          estimatedCost: toNumber(sums._sum.estimatedCost),
        },
      ] as const;
    })
  );
  return Object.fromEntries(
    entries.filter(([, sums]) => sums.sessionCount > 0)
  );
}

async function ownerBreakdownStatements(
  fixture: Fixture
): Promise<{ statements: number; groups: unknown[] }> {
  const { cohort } = await compileSessionSummaryCohorts(usageInput(fixture));
  let statements = 0;
  const query = pg.Client.prototype.query;
  const spy = vi
    .spyOn(pg.Client.prototype, "query")
    .mockImplementation(function (this: pg.Client, ...args: unknown[]) {
      const result = (query as (...a: unknown[]) => unknown).apply(this, args);
      if (result instanceof Promise) {
        statements += 1;
      }
      return result;
    } as typeof query);
  try {
    const limiter = createDbFanoutLimiter();
    const groups = await readUsageGroupsByAssignee(cohort, limiter);
    return { statements, groups };
  } finally {
    spy.mockRestore();
  }
}
