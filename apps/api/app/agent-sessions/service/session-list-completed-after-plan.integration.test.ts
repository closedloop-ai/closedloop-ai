import { randomUUID } from "node:crypto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType } from "@repo/database";
import {
  ROWS_REMOVED_BY_FILTER_LABEL,
  requireIndexPredicate,
  requireRowsRemovedByFilter,
  requireScanNode,
} from "@repo/database/__tests__/test-helpers/explain-plan";
import { makePlannerDecoyOrgIds } from "@repo/database/__tests__/test-helpers/planner-fixture";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  explainCapturedStatement,
  explainWithoutIndex,
} from "@/__tests__/support/captured-statement-plan.test-helpers";
import {
  type ObservedStatement,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  type InsertSessionRows,
  purgeSessionDetailPlanFixture,
  type SessionDetailPlanFixture,
  seedSessionDetailPlanFixture,
} from "@/__tests__/support/session-detail-plan-fixture.test-helpers";
import type { AgentSessionListQuery } from "../validators";
import { readSessionListOffsetPage } from "./session-list-compiled-read";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const SESSION_DETAIL_TABLE = "session_detail";
const COMPLETION_INDEX = "session_detail_organization_id_session_ended_at_idx";

const ORG_ID = randomUUID();
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...makePlannerDecoyOrgIds(19)];
const SESSIONS_PER_ORG = 1000;
const RECENT_SESSIONS = 24;
const RECENT_INACTIVE_SESSIONS = RECENT_SESSIONS / 2;
const HOUR_MS = 3_600_000;

const FIXTURE: SessionDetailPlanFixture = {
  clerkPrefix: "org_iss13654_completed_after_plan_",
  orgIds: ALL_ORG_IDS,
  description: "completedAfter plan fixture",
};

const COUNT_STATEMENT_PATTERN =
  /^\s*SELECT\s+count\(\*\)::int\s+AS\s+total\s+FROM\s+session_detail\s+sd\b/i;

const PLAN_DESCRIPTION = "compiled Sessions list completedAfter count";

describeIfDb(
  "compiled Sessions list completedAfter count plan (ISS-13654)",
  () => {
    let count: ObservedStatement;
    let total: number;

    beforeAll(async () => {
      await purgeSessionDetailPlanFixture(FIXTURE);
      await seedSessionDetailPlanFixture(FIXTURE, insertSessionRows);
      ({ count, total } = await captureBadgeCount());
    });

    afterAll(async () => {
      await purgeSessionDetailPlanFixture(FIXTURE);
    });

    it("counts the inactive sessions completed since the bound, and nothing else", () => {
      expect(total).toBe(RECENT_INACTIVE_SESSIONS);
      expect(count.values).toContain(ORG_ID);
    });

    it("seeks the org and the completion bound in one index and discards no row", async () => {
      const plan = await explainCapturedStatement(count, PLAN_DESCRIPTION);
      const predicate = requireIndexPredicate(plan, SESSION_DETAIL_TABLE);
      expect(predicate).toContain("organization_id");
      expect(predicate).toContain("session_ended_at");
      expect(requireScanNode(plan, SESSION_DETAIL_TABLE)).not.toContain(
        ROWS_REMOVED_BY_FILTER_LABEL
      );
    });

    it("filters the completion bound on the heap when that index is gone", async () => {
      const [plan] = await explainWithoutIndex(
        [count],
        COMPLETION_INDEX,
        PLAN_DESCRIPTION
      );
      const scan = requireScanNode(plan ?? "", SESSION_DETAIL_TABLE);
      expect(requireRowsRemovedByFilter(scan)).toBeGreaterThan(RECENT_SESSIONS);
    });
  }
);

async function captureBadgeCount(): Promise<{
  count: ObservedStatement;
  total: number;
}> {
  const filters = {
    statuses: [SESSION_STATUS.INACTIVE],
    completedAfter: new Date(
      Date.now() - (RECENT_SESSIONS + 0.5) * HOUR_MS
    ).toISOString(),
    quality: "all",
  } as AgentSessionListQuery;
  const observed = await observeStatements(() =>
    readSessionListOffsetPage(
      { organizationId: ORG_ID, filters },
      { offset: 0, limit: 1 }
    )
  );
  const counts = observed.statements.filter((statement) =>
    COUNT_STATEMENT_PATTERN.test(statement.sql)
  );
  if (counts.length !== 1) {
    throw new Error(
      `Expected exactly one compiled count statement, captured ${counts.length}.\n${observed.statements
        .map((statement) => statement.sql)
        .join("\n---\n")}`
    );
  }
  return { count: counts[0], total: observed.result.total };
}

const insertSessionRows: InsertSessionRows = async (db, orgs) => {
  await db.$executeRawUnsafe(
    `INSERT INTO "artifacts" (id, organization_id, type, name, status, updated_at)
     SELECT gen_random_uuid(), org_id, $3::"ArtifactType", n::text,
            CASE WHEN n % 2 = 0 THEN $4 ELSE $5 END, NOW()
       FROM unnest($1::uuid[]) AS org_id,
            generate_series(1, $2::int) AS n`,
    orgs,
    SESSIONS_PER_ORG,
    ArtifactType.SESSION,
    SESSION_STATUS.INACTIVE,
    SESSION_STATUS.ERROR
  );
  await db.$executeRawUnsafe(
    `INSERT INTO "session_detail" (
       artifact_id, compute_target_id, external_session_id,
       session_started_at, session_updated_at, last_activity_at,
       session_ended_at, updated_at
     )
     SELECT a.id, ct.id, 'ext-' || a.id, ended - INTERVAL '10 minutes',
            ended, ended, ended, NOW()
       FROM "artifacts" AS a
       JOIN "compute_targets" AS ct ON ct.organization_id = a.organization_id
       CROSS JOIN LATERAL (
         SELECT (NOW() AT TIME ZONE 'UTC')
                - make_interval(hours => a.name::int) AS ended
       ) AS t
      WHERE a.organization_id = ANY($1::uuid[])`,
    orgs
  );
};
