import { writeFileSync } from "node:fs";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explainCapturedStatement } from "@/__tests__/support/captured-statement-plan.test-helpers";
import { observeStatements } from "@/__tests__/support/db-statement-observer";
import { createNotificationFixture } from "@/__tests__/support/notifications/service-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
} from "@/__tests__/utils/db-helpers";
import { notificationReadService } from "./read-service";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
const executionTimePattern = /Execution Time: ([\d.]+) ms/;
const MAX_P95_MS = 500;
const STEP_TIMEOUT_MS = 25_000;
const OWNED_RECORDS = 100_000;
const TEARDOWN_CHUNKS = 4;
const TEARDOWN_CHUNK_ROWS = Math.ceil(OWNED_RECORDS / TEARDOWN_CHUNKS);
const EXPLAIN_ITERATIONS = 20;
const P95_INDEX = 18;

type Fixture = Awaited<ReturnType<typeof createNotificationFixture>>;

type PlanContext = {
  f: Fixture;
  projectId: string;
  scope: { organizationId: string; userId: string };
};

type PlanScenario = {
  name: string;
  read: (context: PlanContext) => Promise<{ ok: boolean }>;
};

const PLAN_SCENARIOS: readonly PlanScenario[] = [
  {
    name: "list",
    read: ({ scope }) => notificationReadService.list(scope, { limit: 50 }),
  },
  {
    name: "from",
    read: ({ scope, f }) =>
      notificationReadService.list(scope, { limit: 50, from: [f.actorId] }),
  },
  {
    name: "from-no-match",
    read: ({ scope, f }) =>
      notificationReadService.list(scope, { limit: 50, from: [f.recipientId] }),
  },
  {
    name: "my-artifacts-0",
    read: ({ scope }) =>
      notificationReadService.myArtifacts(scope, { limit: 50 }),
  },
  {
    name: "my-artifacts-1",
    read: ({ scope }) =>
      notificationReadService.myArtifacts(scope, {
        limit: 50,
        artifactType: ArtifactType.Session,
      }),
  },
  {
    name: "my-artifacts-2",
    read: ({ scope, projectId }) =>
      notificationReadService.myArtifacts(scope, { limit: 50, projectId }),
  },
  {
    name: "my-artifacts-3",
    read: ({ scope, projectId }) =>
      notificationReadService.myArtifacts(scope, {
        limit: 50,
        artifactType: ArtifactType.Branch,
        projectId,
      }),
  },
  {
    name: "my-artifacts-4",
    read: ({ scope }) =>
      notificationReadService.myArtifacts(scope, {
        limit: 50,
        status: ["status-1"],
      }),
  },
  {
    name: "my-artifacts-5",
    read: ({ scope, projectId }) =>
      notificationReadService.myArtifacts(scope, {
        limit: 50,
        artifactType: ArtifactType.Branch,
        projectId,
        status: ["status-1"],
      }),
  },
  {
    name: "my-artifact-statuses",
    read: async ({ scope }) => ({
      ok: true,
      value: await notificationReadService.myArtifactStatuses(scope),
    }),
  },
];

const report: {
  name: string;
  p95Ms: number | undefined;
  samples: number[];
  plan: string;
}[] = [];

suite("notification production plans at 100k owned records", () => {
  let context: PlanContext;

  beforeAll(async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const projectId = await createTestProject(f.organizationId, f.actorId);
    context = {
      f,
      projectId,
      scope: { organizationId: f.organizationId, userId: f.recipientId },
    };
    await withDb(async (db) => {
      await db.$executeRaw(Prisma.sql`INSERT INTO artifacts (id, organization_id, assignee_id, type, name, status, project_id, created_at, updated_at)
        SELECT gen_random_uuid(), ${f.organizationId}::uuid, ${f.recipientId}::uuid,
          (ARRAY[${ArtifactType.Document}, ${ArtifactType.Branch}, ${ArtifactType.Deployment}, ${ArtifactType.Session}]::"ArtifactType"[])[1 + (i % 4)], 'perf fixture', 'status-' || (i % 4)::text,
          CASE WHEN i % 4 = 3 THEN NULL ELSE ${projectId}::uuid END, now(), now() - (i * interval '1 millisecond') FROM generate_series(1, ${OWNED_RECORDS}) i`);
      await db.$executeRaw(Prisma.sql`INSERT INTO comment_threads (id, organization_id, artifact_id, created_at, updated_at)
        SELECT gen_random_uuid(), ${f.organizationId}::uuid, ${f.artifactId}::uuid, now(), now() FROM generate_series(1, ${OWNED_RECORDS})`);
    });
  }, STEP_TIMEOUT_MS);

  beforeAll(async () => {
    const { f } = context;
    await withDb(async (db) => {
      await db.$executeRaw(Prisma.sql`INSERT INTO comments (id, thread_id, author_id, body, body_format, created_at, updated_at)
        SELECT gen_random_uuid(), t.id, ${f.actorId}::uuid, '{}'::jsonb, ${CommentBodyFormat.RichV1}::"CommentBodyFormat", now(), now() FROM comment_threads t WHERE t.organization_id = ${f.organizationId}::uuid AND t.id <> ${f.threadId}::uuid`);
      await db.$executeRaw(Prisma.sql`INSERT INTO notifications (id, organization_id, recipient_id, type, category, source, artifact_id, artifact_type, thread_id, actor_id, actor_kind, created_at, last_activity_at)
        SELECT gen_random_uuid(), ${f.organizationId}::uuid, ${f.recipientId}::uuid, ${NotificationType.Mention}::"NotificationType", ${NotificationCategory.Direct}::"NotificationCategory", ${NotificationSource.Native}::"NotificationSource", ${f.artifactId}::uuid, ${ArtifactType.Branch}::"ArtifactType", t.id::text, ${f.actorId}::uuid, ${NotificationActorKind.User}::"NotificationActorKind", now(), now() - (row_number() OVER () * interval '1 millisecond') FROM comment_threads t WHERE t.organization_id = ${f.organizationId}::uuid AND t.id <> ${f.threadId}::uuid`);
    });
  }, STEP_TIMEOUT_MS);

  beforeAll(async () => {
    await withDb(async (db) => {
      await db.$executeRaw`ANALYZE artifacts`;
      await db.$executeRaw`ANALYZE notifications`;
      await db.$executeRaw`ANALYZE comments`;
      await db.$executeRaw`ANALYZE comment_threads`;
    });
  }, STEP_TIMEOUT_MS);

  afterAll(async () => {
    await tracker.cleanup();
  }, STEP_TIMEOUT_MS);

  for (let chunk = 0; chunk < TEARDOWN_CHUNKS; chunk += 1) {
    afterAll(async () => {
      await withDb(
        (db) =>
          db.$executeRaw`DELETE FROM artifacts WHERE id IN (SELECT id FROM artifacts WHERE organization_id = ANY(${orgs}::uuid[]) LIMIT ${TEARDOWN_CHUNK_ROWS})`
      );
    }, STEP_TIMEOUT_MS);
  }

  for (let chunk = 0; chunk < TEARDOWN_CHUNKS; chunk += 1) {
    afterAll(async () => {
      await withDb(
        (db) =>
          db.$executeRaw`DELETE FROM comment_threads WHERE id IN (SELECT id FROM comment_threads WHERE organization_id = ANY(${orgs}::uuid[]) LIMIT ${TEARDOWN_CHUNK_ROWS})`
      );
    }, STEP_TIMEOUT_MS);
  }

  afterAll(async () => {
    await withDb((db) =>
      db.notification.deleteMany({ where: { organizationId: { in: orgs } } })
    );
  }, STEP_TIMEOUT_MS);

  it(
    "seeds 100k notifications and 100k owned artifacts for the recipient",
    async () => {
      const { f } = context;
      expect(
        await withDb((db) =>
          db.notification.count({
            where: {
              organizationId: f.organizationId,
              recipientId: f.recipientId,
            },
          })
        )
      ).toBe(OWNED_RECORDS);
      expect(
        await withDb((db) =>
          db.artifact.count({
            where: {
              organizationId: f.organizationId,
              assigneeId: f.recipientId,
            },
          })
        )
      ).toBe(OWNED_RECORDS);
    },
    STEP_TIMEOUT_MS
  );

  it.each(PLAN_SCENARIOS)(
    "records the EXPLAIN plan and p95 for $name",
    async (scenario) => {
      const observed = await observeStatements(() => scenario.read(context));
      expect(observed.result.ok).toBe(true);
      const statement = observed.statements.find(
        (row) =>
          row.sql.trimStart().startsWith("SELECT") &&
          (row.sql.includes("FROM notifications") ||
            row.sql.includes('"artifacts"') ||
            row.sql.includes("FROM artifacts"))
      );
      expect(statement).toBeDefined();
      if (!statement) {
        throw new Error("No production list statement captured");
      }
      const samples: number[] = [];
      let plan = "";
      for (let iteration = 0; iteration < EXPLAIN_ITERATIONS; iteration += 1) {
        plan = await explainCapturedStatement(statement, scenario.name);
        const time = executionTimePattern.exec(plan)?.[1];
        if (!time) {
          throw new Error("EXPLAIN omitted execution time");
        }
        samples.push(Number(time));
      }
      samples.sort((a, b) => a - b);
      const p95Ms = samples[P95_INDEX];
      expect(p95Ms).toBeLessThan(MAX_P95_MS);
      report.push({ name: scenario.name, p95Ms, samples, plan });
    },
    STEP_TIMEOUT_MS
  );

  it(
    "covers every scenario and writes the report when asked",
    () => {
      if (process.env.NOTIFICATION_PLAN_REPORT) {
        writeFileSync(
          process.env.NOTIFICATION_PLAN_REPORT,
          JSON.stringify(report, null, 2)
        );
      }
      expect(report).toHaveLength(PLAN_SCENARIOS.length);
    },
    STEP_TIMEOUT_MS
  );
});
