import { randomUUID } from "node:crypto";
import { InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { analyzeOnSeedingConnection } from "@/__tests__/utils/fixture-db";
import type { InsightsScopeContext } from "@/app/insights/service/scope";
import { fetchUserBreakdown } from "@/app/insights/service/session-queries";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T00:00:00.000Z");
const IN_WINDOW = new Date("2026-06-10T12:00:00.000Z");
const OUT_OF_WINDOW = new Date("2026-01-15T12:00:00.000Z");

const TIED_EMAILS = [
  "zoe.tied@example.test",
  "yara.tied@example.test",
  "quinn.tied@example.test",
  "iris.tied@example.test",
  "dana.tied@example.test",
  "alice.tied@example.test",
];
const TIED_EMAILS_ASCENDING = [...TIED_EMAILS].sort();
const BUSIEST_EMAIL = "mid.busiest@example.test";

const TIED_SESSIONS = 2;
const BUSIEST_SESSIONS = 5;

const CUTOFF_LIMIT = 50;
const CUTOFF_USERS = 51;
const CUTOFF_SESSIONS = 1;
const CUTOFF_EMAILS_ASCENDING = Array.from(
  { length: CUTOFF_USERS },
  (_, index) => `cut-${String(index).padStart(2, "0")}@example.test`
).sort();
const CUTOFF_DROPPED_EMAIL = CUTOFF_EMAILS_ASCENDING.at(-1);
const CUTOFF_OWNER_EMAIL = "cut-owner@example.test";

describeIfDb("fetchUserBreakdown ordering (ISS-8052)", () => {
  it("breaks an equal session count on the email, ascending", async () => {
    const buckets = await withCorpus((ctx) =>
      fetchUserBreakdown(ctx, WINDOW_START, WINDOW_END)
    );

    expect(buckets.map((bucket) => bucket.value)).toEqual([
      BUSIEST_SESSIONS,
      ...TIED_EMAILS.map(() => TIED_SESSIONS),
    ]);
    expect(buckets.map((bucket) => bucket.label)).toEqual([
      BUSIEST_EMAIL,
      ...TIED_EMAILS_ASCENDING,
    ]);
  });

  it("counts only in-window sessions and excludes another organization's", async () => {
    const scoped = await autoRollbackTransaction(async () => {
      const ctx = await seedCorpus();
      await seedCorpus();
      return await fetchUserBreakdown(ctx, WINDOW_START, WINDOW_END);
    });

    expect(scoped).toHaveLength(TIED_EMAILS.length + 1);
    expect(scoped.map((bucket) => bucket.value)).toEqual([
      BUSIEST_SESSIONS,
      ...TIED_EMAILS.map(() => TIED_SESSIONS),
    ]);
  });

  it("pins which tied user the 50-row cutoff drops", async () => {
    const buckets = await autoRollbackTransaction(async () => {
      const ctx = await seedCutoffCorpus();
      return await fetchUserBreakdown(ctx, WINDOW_START, WINDOW_END);
    });

    expect(buckets).toHaveLength(CUTOFF_LIMIT);
    expect(buckets.map((bucket) => bucket.value)).toEqual(
      Array.from({ length: CUTOFF_LIMIT }, () => CUTOFF_SESSIONS)
    );

    const labels = buckets.map((bucket) => bucket.label);
    expect(labels).toEqual(CUTOFF_EMAILS_ASCENDING.slice(0, CUTOFF_LIMIT));
    expect(labels).not.toContain(CUTOFF_DROPPED_EMAIL);
  });
});

describeIfDb("fetchUserBreakdown person (ISS-12251 D-4)", () => {
  it("credits each session to its creator, not its recorder or its Owner", async () => {
    const { buckets, creator } = await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const [creatorUser, recorderUser, assigneeUser] = await Promise.all(
        ["creator", "recorder", "assignee"].map((role) =>
          createTestUser(organizationId, {
            email: `${role}@example.test`,
            firstName: null,
            lastName: null,
          })
        )
      );
      await withDb(async (db) => {
        const computeTarget = await db.computeTarget.create({
          data: {
            organizationId,
            userId: recorderUser.id,
            machineName: `user-breakdown-person-${organizationId}`,
            platform: "darwin",
          },
          select: { id: true },
        });
        const artifact = await db.artifact.create({
          data: {
            organizationId,
            type: ArtifactType.SESSION,
            name: "user-breakdown-person",
            status: SESSION_STATUS.INACTIVE,
            createdById: creatorUser.id,
            assigneeId: assigneeUser.id,
          },
          select: { id: true },
        });
        await db.sessionDetail.create({
          data: {
            organizationId,
            artifactId: artifact.id,
            computeTargetId: computeTarget.id,
            externalSessionId: `user-breakdown-person-${artifact.id}`,
            harness: "claude",
            sessionStartedAt: IN_WINDOW,
            sessionUpdatedAt: IN_WINDOW,
            lastActivityAt: IN_WINDOW,
          },
          select: { artifactId: true },
        });
      });
      const ctx: InsightsScopeContext = {
        organizationId,
        userId: creatorUser.id,
        scope: InsightsScope.Org,
      };
      return {
        buckets: await fetchUserBreakdown(ctx, WINDOW_START, WINDOW_END),
        creator: creatorUser,
      };
    });

    expect(buckets).toEqual([
      { key: creator.id, label: "creator@example.test", value: 1 },
    ]);
  });
});

function withCorpus<T>(
  read: (ctx: InsightsScopeContext) => Promise<T>
): Promise<T> {
  return autoRollbackTransaction(async () => {
    const ctx = await seedCorpus();
    return await read(ctx);
  });
}

async function seedCorpus(): Promise<InsightsScopeContext> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId, {
    email: BUSIEST_EMAIL,
    firstName: null,
    lastName: null,
  });
  const tied: Awaited<ReturnType<typeof createTestUser>>[] = [];
  for (const email of TIED_EMAILS) {
    tied.push(
      await createTestUser(organizationId, {
        email,
        firstName: null,
        lastName: null,
      })
    );
  }

  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: owner.id,
        machineName: `user-breakdown-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });

    const createSession = async (
      userId: string,
      startedAt: Date,
      label: string
    ) => {
      const artifact = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.SESSION,
          name: `user-breakdown-session-${label}`,
          status: SESSION_STATUS.INACTIVE,
          createdById: userId,
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: artifact.id,
          computeTargetId: computeTarget.id,
          externalSessionId: `user-breakdown-ext-${artifact.id}`,
          harness: "claude",
          sessionStartedAt: startedAt,
          sessionUpdatedAt: startedAt,
          lastActivityAt: startedAt,
        },
        select: { artifactId: true },
      });
    };

    for (const [index, user] of [...tied, owner].entries()) {
      const sessions = user.id === owner.id ? BUSIEST_SESSIONS : TIED_SESSIONS;
      for (let n = 0; n < sessions; n++) {
        await createSession(user.id, IN_WINDOW, `${index}-${n}`);
      }
      await createSession(user.id, OUT_OF_WINDOW, `${index}-outside`);
    }
  });

  await analyzeSeededTables();

  return { organizationId, userId: owner.id, scope: InsightsScope.Org };
}

async function seedCutoffCorpus(): Promise<InsightsScopeContext> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId, {
    email: CUTOFF_OWNER_EMAIL,
    firstName: null,
    lastName: null,
  });

  const seedOrder = [...CUTOFF_EMAILS_ASCENDING]
    .reverse()
    .map((email) => ({ id: randomUUID(), email }));

  await withDb(async (db) => {
    await db.user.createMany({
      data: seedOrder.map(({ id, email }) => ({
        id,
        organizationId,
        clerkId: `clerk_test_user_${id}`,
        email,
        firstName: null,
        lastName: null,
      })),
    });

    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: owner.id,
        machineName: `user-breakdown-cutoff-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });

    const sessions = seedOrder.flatMap(({ id }) =>
      Array.from({ length: CUTOFF_SESSIONS }, () => ({
        artifactId: randomUUID(),
        userId: id,
      }))
    );

    await db.artifact.createMany({
      data: sessions.map(({ artifactId, userId }) => ({
        id: artifactId,
        organizationId,
        type: ArtifactType.SESSION,
        name: `user-breakdown-cutoff-session-${artifactId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: userId,
      })),
    });
    await db.sessionDetail.createMany({
      data: sessions.map(({ artifactId }) => ({
        organizationId,
        artifactId,
        computeTargetId: computeTarget.id,
        externalSessionId: `user-breakdown-cutoff-ext-${artifactId}`,
        harness: "claude",
        sessionStartedAt: IN_WINDOW,
        sessionUpdatedAt: IN_WINDOW,
        lastActivityAt: IN_WINDOW,
      })),
    });
  });

  await analyzeSeededTables();

  return { organizationId, userId: owner.id, scope: InsightsScope.Org };
}

const SEEDED_TABLES = ["session_detail", "artifacts", "users"] as const;

function analyzeSeededTables(): Promise<void> {
  return withDb((db) =>
    analyzeOnSeedingConnection(db, SEEDED_TABLES, "the ISS-8052 user breakdown")
  );
}
