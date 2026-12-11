import { randomUUID } from "node:crypto";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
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
  explainWithoutLeadingIndexes,
  IndexDependentPolicy,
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
import {
  readSessionListKeyset,
  readSessionListOffsetPage,
} from "./session-list-compiled-read";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const SESSION_DETAIL_TABLE = "session_detail";

const ORG_ID = randomUUID();
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...makePlannerDecoyOrgIds(19)];
const SESSIONS_PER_ORG = 500;

const FIXTURE: SessionDetailPlanFixture = {
  clerkPrefix: "org_iss13034_org_scope_plan_",
  orgIds: ALL_ORG_IDS,
  description: "org-scope plan fixture",
};

const COMPILED_STATEMENT_PATTERN = /\bFROM\s+session_detail\s+sd\b/i;

const LIST_FILTERS = { quality: "all" } as AgentSessionListQuery;

const PLAN_DESCRIPTION = "compiled sessions list statement";

const PAGE_LIMIT = 10;

const CapturedRead = {
  OffsetPage: "offset page",
  KeysetFirstPage: "keyset first page",
  KeysetCursorPage: "keyset cursor page",
} as const;
type CapturedRead = (typeof CapturedRead)[keyof typeof CapturedRead];

type LabeledStatement = {
  read: CapturedRead;
  label: string;
  statement: ObservedStatement;
};

describeIfDb("compiled Sessions list org-scope plan (ISS-13034)", () => {
  let captured: Record<CapturedRead, ObservedStatement[]>;
  let statements: LabeledStatement[];

  beforeAll(async () => {
    await purgeSessionDetailPlanFixture(FIXTURE);
    await seedSessionDetailPlanFixture(FIXTURE, insertSessionRows);
    captured = await captureCompiledReads();
    statements = Object.values(CapturedRead).flatMap((read) =>
      captured[read].map((statement, index) => ({
        read,
        label: `${read} statement ${index}`,
        statement,
      }))
    );
  });

  afterAll(async () => {
    await purgeSessionDetailPlanFixture(FIXTURE);
  });

  it("captures the offset page, its count and both keyset pages, bound to the org", () => {
    expect(captured[CapturedRead.OffsetPage].length).toBeGreaterThanOrEqual(2);
    expect(captured[CapturedRead.KeysetFirstPage].length).toBeGreaterThan(0);
    expect(captured[CapturedRead.KeysetCursorPage].length).toBeGreaterThan(0);
    for (const { label, statement } of statements) {
      expect(statement.values, label).toContain(ORG_ID);
    }
  });

  it("pushes the org predicate into an index and discards no other tenant's rows", async () => {
    for (const { read, label, statement } of statements) {
      const plan = await explainCapturedStatement(statement, PLAN_DESCRIPTION);
      expect(
        requireIndexPredicate(plan, SESSION_DETAIL_TABLE),
        label
      ).toContain("organization_id");
      const scan = requireScanNode(plan, SESSION_DETAIL_TABLE);
      if (
        read === CapturedRead.KeysetCursorPage &&
        scan.includes(ROWS_REMOVED_BY_FILTER_LABEL)
      ) {
        expect(requireRowsRemovedByFilter(scan), label).toBeLessThanOrEqual(
          PAGE_LIMIT
        );
      } else {
        expect(scan, label).not.toContain(ROWS_REMOVED_BY_FILTER_LABEL);
      }
    }
  });

  it("regresses to a cross-tenant scan when no org-leading index can serve it", async () => {
    const plans = await explainWithoutLeadingIndexes(
      statements.map(({ statement }) => statement),
      {
        table: SESSION_DETAIL_TABLE,
        leadingColumn: "organization_id",
        dependents: IndexDependentPolicy.KeepDependentIndexes,
      },
      PLAN_DESCRIPTION
    );
    for (const [index, plan] of plans.entries()) {
      const label = statements[index]?.label;
      const scan = requireScanNode(plan, SESSION_DETAIL_TABLE);
      expect(scan, label).toContain(ROWS_REMOVED_BY_FILTER_LABEL);
      expect(requireRowsRemovedByFilter(scan), label).toBeGreaterThan(
        SESSIONS_PER_ORG
      );
    }
  });
});

async function captureCompiledReads(): Promise<
  Record<CapturedRead, ObservedStatement[]>
> {
  const offset = await observeStatements(() =>
    readSessionListOffsetPage(
      { organizationId: ORG_ID, filters: LIST_FILTERS },
      { offset: 0, limit: PAGE_LIMIT }
    )
  );
  const first = await observeStatements(() => readKeysetPage());
  const cursor = first.result.body.nextCursor;
  if (cursor === undefined) {
    throw new Error(
      "The first keyset page returned no cursor, so no resumed page can be captured."
    );
  }
  const resumed = await observeStatements(() => readKeysetPage(cursor));
  return {
    [CapturedRead.OffsetPage]: compiledStatements(
      CapturedRead.OffsetPage,
      offset.statements
    ),
    [CapturedRead.KeysetFirstPage]: compiledStatements(
      CapturedRead.KeysetFirstPage,
      first.statements
    ),
    [CapturedRead.KeysetCursorPage]: compiledStatements(
      CapturedRead.KeysetCursorPage,
      resumed.statements
    ),
  };
}

async function readKeysetPage(cursor?: string) {
  const read = await readSessionListKeyset(
    {
      pageMode: ListPageMode.Keyset,
      limit: PAGE_LIMIT,
      ...(cursor === undefined ? {} : { cursor }),
    },
    { organizationId: ORG_ID }
  );
  if (!read.ok) {
    throw new Error(`The keyset read was refused: ${read.refused.code}`);
  }
  return read;
}

function compiledStatements(
  read: CapturedRead,
  observed: readonly ObservedStatement[]
): ObservedStatement[] {
  const compiled = observed.filter((statement) =>
    COMPILED_STATEMENT_PATTERN.test(statement.sql)
  );
  if (compiled.length === 0) {
    throw new Error(
      `No compiled Sessions list statement was captured for the ${read}, so every assertion below would be about nothing.\n${observed
        .map((statement) => statement.sql)
        .join("\n---\n")}`
    );
  }
  return compiled;
}

const insertSessionRows: InsertSessionRows = async (db, orgs) => {
  await db.$executeRawUnsafe(
    `INSERT INTO "artifacts" (id, organization_id, type, name, status, updated_at)
     SELECT gen_random_uuid(), org_id, $3::"ArtifactType", $4 || n, $5, NOW()
       FROM unnest($1::uuid[]) AS org_id,
            generate_series(1, $2::int) AS n`,
    orgs,
    SESSIONS_PER_ORG,
    ArtifactType.SESSION,
    FIXTURE.clerkPrefix,
    SESSION_STATUS.INACTIVE
  );
  await db.$executeRawUnsafe(
    `INSERT INTO "session_detail" (
       artifact_id, compute_target_id, external_session_id,
       session_started_at, session_updated_at, last_activity_at, updated_at
     )
     SELECT a.id, ct.id, 'ext-' || a.id, NOW(), NOW(), NOW(), NOW()
       FROM "artifacts" AS a
       JOIN "compute_targets" AS ct ON ct.organization_id = a.organization_id
      WHERE a.organization_id = ANY($1::uuid[])`,
    orgs
  );
};
