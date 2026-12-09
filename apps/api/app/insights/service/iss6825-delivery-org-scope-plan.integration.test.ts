import { randomUUID } from "node:crypto";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { InsightsScope } from "@repo/api/src/types/insights";
import { GitHubPRState } from "@repo/database";
import {
  ROWS_REMOVED_BY_FILTER_LABEL,
  requireIndexPredicate,
  requireRowsRemovedByFilter,
  requireScanNode,
} from "@repo/database/__tests__/test-helpers/explain-plan";
import {
  analyzeTables,
  makePlannerDecoyOrgIds,
  purgeFixtureOrganizations,
} from "@repo/database/__tests__/test-helpers/planner-fixture";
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
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";
import { fetchMergedPrs } from "@/app/insights/merged-pr-queries";
import type { InsightsScopeContext } from "@/app/insights/service/scope";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PR_SCAN_NODE = "pull_request_detail p";

const PR_TABLE = "pull_request_detail";
const ORG_COLUMN = "organization_id";

const FIXTURE_CLERK_PREFIX = "org_iss6825_delivery_plan_";

const ORG_ID = randomUUID();
const DECOY_ORG_IDS = makePlannerDecoyOrgIds();
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...DECOY_ORG_IDS];

const PRS_PER_ORG = 2000;

const SPREAD_DAYS = 730;

const WINDOW_START = new Date("2026-08-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-08-31T23:59:59.999Z");

const CTX: InsightsScopeContext = {
  organizationId: ORG_ID,
  userId: ORG_ID,
  scope: InsightsScope.Org,
};

const SEEDED_TABLES = [
  "organizations",
  "artifacts",
  "branch_detail",
  "pull_request_detail",
  "artifact_links",
];

describeIfDb("ISS-6825 delivery org-scope plan", () => {
  let statements: ObservedStatement[];
  const seedAbort = new AbortController();
  let setup: Promise<void> = Promise.resolve();

  beforeAll(() => {
    setup = (async () => {
      await sweep();
      await seed(seedAbort.signal);
      statements = await captureMergedPrStatements();
    })();
    return setup;
  });

  afterAll(async () => {
    seedAbort.abort();
    await setup.catch(() => undefined);
    await sweep();
  }, TEARDOWN_TIMEOUT_MS);

  it("captures bound, non-trivial merged-PR statements from the production reads", () => {
    expect(statements.length).toBeGreaterThan(0);
    expect(
      mergedCountHolder.value,
      "the seeded window admitted no merged PRs, so every plan below describes a statement that finds nothing"
    ).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement.sql).toContain(PR_TABLE);
      expect(statement.values).toContain(ORG_ID);
    }
  });

  it("issues exactly one org-scoped PR statement per merged-PR read", () => {
    expect(prStatementCounts.scan).toBe(1);
  });

  it("seeks the tenant on the PR row and discards no other tenant's rows", async () => {
    for (const [index, statement] of statements.entries()) {
      const plan = await explainCapturedStatement(statement, PLAN_DESCRIPTION);

      expect(
        requireIndexPredicate(plan, PR_SCAN_NODE),
        `statement ${index}`
      ).toContain(ORG_COLUMN);

      expect(
        requireScanNode(plan, PR_SCAN_NODE),
        `statement ${index}`
      ).not.toContain(ROWS_REMOVED_BY_FILTER_LABEL);
    }
  });

  it("regresses to discarding other tenants' rows with no org-leading PR index", async () => {
    const plans = await explainWithoutLeadingIndexes(
      statements,
      ORG_LEADING_PR_INDEXES,
      PLAN_DESCRIPTION
    );

    for (const [index, plan] of plans.entries()) {
      const scan = requireScanNode(plan, PR_SCAN_NODE);
      expect(scan, `statement ${index}`).toContain(
        ROWS_REMOVED_BY_FILTER_LABEL
      );
      expect(
        requireRowsRemovedByFilter(scan),
        `statement ${index}`
      ).toBeGreaterThan(0);
    }
  });
});

async function captureMergedPrStatements(): Promise<ObservedStatement[]> {
  const scan = await observeStatements(() =>
    fetchMergedPrs(CTX, WINDOW_START, WINDOW_END)
  );
  mergedCountHolder.value = scan.result.length;
  const orgScopedPrStatements = (observed: readonly ObservedStatement[]) =>
    observed.filter(
      (statement) =>
        statement.sql.includes(PR_SCAN_NODE) &&
        statement.values.includes(ORG_ID)
    );
  prStatementCounts.scan = orgScopedPrStatements(scan.statements).length;
  const captured = orgScopedPrStatements(scan.statements);
  if (captured.length === 0) {
    throw new Error(
      `No org-scoped ${PR_TABLE} statement was captured from the production reads, so every assertion below would be about nothing. The capture pattern no longer describes the queries this suite plans.\n${scan.statements
        .map((statement) => statement.sql)
        .join("\n---\n")}`
    );
  }
  return captured;
}

const mergedCountHolder: { value: number } = { value: 0 };

const prStatementCounts: { scan: number } = { scan: 0 };

const PLAN_DESCRIPTION = "iss6825 delivery statement";

const ORG_LEADING_PR_INDEXES = {
  table: PR_TABLE,
  leadingColumn: ORG_COLUMN,
  dependents: IndexDependentPolicy.KeepDependentIndexes,
} as const;

async function seed(signal: AbortSignal): Promise<void> {
  const orgIds = [...ALL_ORG_IDS];
  const statements: [string, ...unknown[]][] = [
    [
      `INSERT INTO organizations (id, clerk_id, name, slug, updated_at)
       SELECT org_id, $2::text || org_id, 'iss6825 ' || org_id,
              'iss6825-' || org_id, NOW()
         FROM unnest($1::uuid[]) AS org_id`,
      orgIds,
      FIXTURE_CLERK_PREFIX,
    ],
    [
      `INSERT INTO users (id, clerk_id, organization_id, email, updated_at)
       SELECT org_id, 'user_iss6825_' || org_id, org_id,
              'iss6825-' || org_id || '@example.test', NOW()
         FROM unnest($1::uuid[]) AS org_id`,
      orgIds,
    ],
    [
      `INSERT INTO artifacts (id, organization_id, type, name, status, created_by_id, created_at, updated_at)
       SELECT ${BRANCH_ID_SQL}, org_id, 'BRANCH',
              'iss6825-branch-' || g, 'ACTIVE', org_id,
              TIMESTAMP '2026-08-15' - ((g % $3::int) * INTERVAL '1 day'), NOW()
         ${PER_ORG_ROWS_SQL}`,
      orgIds,
      PRS_PER_ORG,
      SPREAD_DAYS,
    ],
    [
      `INSERT INTO branch_detail (artifact_id, organization_id, repository_full_name, branch_name, has_wrote_session, updated_at)
       SELECT ${BRANCH_ID_SQL}, org_id,
              'acme/iss6825-' || left(org_id::text, 8), 'iss6825-branch-' || g,
              TRUE, NOW()
         ${PER_ORG_ROWS_SQL}`,
      orgIds,
      PRS_PER_ORG,
    ],
    [
      `INSERT INTO artifacts (id, organization_id, type, name, status, created_by_id, created_at, updated_at)
       SELECT ${SESSION_ID_SQL}, org_id, 'SESSION',
              'iss6825-session-' || g, 'inactive', NULL, NOW(), NOW()
         ${PER_ORG_ROWS_SQL}`,
      orgIds,
      PRS_PER_ORG,
    ],
    [
      `INSERT INTO pull_request_detail
         (id, organization_id, branch_artifact_id, number, repository_full_name,
          pr_state, merged_at, additions, deletions, is_current, last_verified_at)
       SELECT gen_random_uuid(), org_id, ${BRANCH_ID_SQL}, g,
              'acme/iss6825-' || left(org_id::text, 8),
              $3::"GitHubPRState",
              TIMESTAMP '2026-08-15' - ((g % $4::int) * INTERVAL '1 day'),
              40, 2, true, NOW()
         ${PER_ORG_ROWS_SQL}`,
      orgIds,
      PRS_PER_ORG,
      GitHubPRState.MERGED,
      SPREAD_DAYS,
    ],
    [
      `INSERT INTO artifact_links
         (id, organization_id, source_id, target_id, link_type, metadata, branch_participation, created_at)
       SELECT gen_random_uuid(), org_id, ${SESSION_ID_SQL}, ${BRANCH_ID_SQL},
              'RELATES_TO', '{"linkKind":"session_pr"}'::jsonb, $3::text, NOW()
         ${PER_ORG_ROWS_SQL}`,
      orgIds,
      PRS_PER_ORG,
      BranchParticipationKind.Wrote,
    ],
  ];
  await withFixtureRawClient("the ISS-6825 fixture seed", async (client) => {
    for (const [sql, ...values] of statements) {
      signal.throwIfAborted();
      await client.$executeRawUnsafe(sql, ...values);
    }
    await analyzeTables(client, SEEDED_TABLES);
  });
}

async function sweep(): Promise<void> {
  await withFixtureRawClient("the ISS-6825 fixture sweep", async (client) => {
    const scope =
      "(SELECT id FROM organizations WHERE clerk_id LIKE $1 || '%')";
    await purgeFixtureOrganizations(client, {
      selector: scope,
      leafDeletes: [
        `DELETE FROM artifact_links WHERE organization_id IN ${scope}`,
        `DELETE FROM pull_request_detail WHERE organization_id IN ${scope}`,
        `DELETE FROM session_detail WHERE artifact_id IN (
           SELECT id FROM artifacts WHERE organization_id IN ${scope})`,
        `DELETE FROM artifacts WHERE organization_id IN ${scope}`,
        `DELETE FROM compute_targets WHERE organization_id IN ${scope}`,
        `DELETE FROM users WHERE organization_id IN ${scope}`,
      ],
      values: [FIXTURE_CLERK_PREFIX],
      label: "ISS-6825 delivery plan-guard fixture sweep failed",
    });
  });
}

const TEARDOWN_TIMEOUT_MS = 40_000;

const BRANCH_ID_SQL = `(left(org_id::text, 8) || '-0000-4000-8001-' || lpad(to_hex(g), 12, '0'))::uuid`;
const SESSION_ID_SQL = `(left(org_id::text, 8) || '-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid`;

const PER_ORG_ROWS_SQL = `FROM unnest($1::uuid[]) AS fixture(org_id),
            generate_series(1, $2::int) AS g`;
