import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { SESSION_CANDIDATE_CHUNK_SIZE } from "@/app/agent-sessions/service/session-candidate-stream";
import { computeCohortPerformance } from "./cohort-performance";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const COHORT_SIZE = SESSION_CANDIDATE_CHUNK_SIZE + 1;
const BASELINE_SIZE = 4;
const IN_WINDOW_START = new Date("2026-07-01T00:00:00.000Z");
const IN_WINDOW_END = new Date("2026-07-31T00:00:00.000Z");
const BASELINE_AT = new Date("2026-07-15T00:00:00.000Z");
const COHORT_SESSION_STATEMENT = /FROM "public"\."session_detail"/i;
const SESSION_LINES_ADDED = 10;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLLBACK_TX_OPTIONS = { maxWait: 5000, timeout: 20_000 };

describeIfDb("computeCohortPerformance against real Postgres", () => {
  it("walks a cohort past one chunk whole, and excludes all of it from the baseline", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const cohortIds = await seedSessions(organizationId, user.id, {
        label: "cohort",
        count: COHORT_SIZE,
        startedAt: (index) => (index === 0 ? IN_WINDOW_START : IN_WINDOW_END),
      });
      await seedSessions(organizationId, user.id, {
        label: "baseline",
        count: BASELINE_SIZE,
        startedAt: () => BASELINE_AT,
      });

      const { result, statements } = await observeStatements(() =>
        withDb((db) =>
          computeCohortPerformance(db, organizationId, cohortIds, {
            cohortSampled: false,
          })
        )
      );

      const sessionReads = matching(statements, COHORT_SESSION_STATEMENT);
      const cohortChunks = sessionReads.filter(
        (statement) =>
          statement.sql.includes("IN (") && !statement.sql.includes("NOT IN (")
      );
      expect(cohortChunks).toHaveLength(
        Math.ceil(COHORT_SIZE / SESSION_CANDIDATE_CHUNK_SIZE)
      );
      expect(
        cohortChunks.reduce((total, statement) => total + statement.rows, 0)
      ).toBe(COHORT_SIZE);

      const baselineReads = sessionReads.filter((statement) =>
        statement.sql.includes("NOT IN (")
      );
      expect(baselineReads.length).toBeGreaterThan(0);
      for (const read of baselineReads) {
        const bound = new Set(read.values.filter(isUuid));
        for (const cohortId of cohortIds) {
          expect(bound.has(cohortId)).toBe(true);
        }
      }

      expect(result.successRate).toBe(0);
      expect(result.mergedPrs).toBe(0);
      expect(result.mergedPrsTruncated).toBe(false);
    }, ROLLBACK_TX_OPTIONS);
  });
});

function isUuid(value: unknown): boolean {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

async function seedSessions(
  organizationId: string,
  userId: string,
  input: {
    label: string;
    count: number;
    startedAt: (index: number) => Date;
  }
): Promise<string[]> {
  const unique = randomUUID().replaceAll("-", "").slice(0, 8);
  const artifactIds = Array.from({ length: input.count }, () => randomUUID());
  return await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: `machine-${input.label}-${unique}`,
        platform: "darwin",
      },
      select: { id: true },
    });
    await db.artifact.createMany({
      data: artifactIds.map((id, index) => ({
        id,
        organizationId,
        type: ArtifactType.SESSION,
        name: `session-${input.label}-${unique}-${index}`,
        status: SESSION_STATUS.ACTIVE,
      })),
    });
    await db.sessionDetail.createMany({
      data: artifactIds.map((artifactId, index) => ({
        organizationId,
        artifactId,
        computeTargetId: computeTarget.id,
        externalSessionId: `ext-${input.label}-${unique}-${index}`,
        harness: "claude",
        sessionStartedAt: input.startedAt(index),
        sessionUpdatedAt: input.startedAt(index),
        lastActivityAt: input.startedAt(index),
        linesAdded: SESSION_LINES_ADDED,
        linesRemoved: 0,
        estimatedCost: 1,
      })),
    });
    return artifactIds;
  });
}
