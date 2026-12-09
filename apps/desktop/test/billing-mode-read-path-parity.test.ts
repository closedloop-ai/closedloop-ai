import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, vi } from "vitest";
import type { AgentSessionUsageAggregateFilters } from "../src/main/agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { getSharedBranchUsage } from "../src/main/branch/shared-branches-api.js";
import {
  readBranchUsageEventRows,
  readBranchUsageTokenRows,
} from "../src/main/database/branch-reads.js";
import { getSessionLedger } from "../src/main/session/session-usage-totals.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";
import { buildUsageSummary } from "../src/main/session/shared-agent-sessions-usage-summary.js";
import {
  billingLedger,
  normalizeBillingMode,
} from "../src/shared/billing-mode.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  BILLING_SEED_RESOLVED_MODE,
  type BillingSeedDb,
  seedLegacyUnknownBillingSession,
} from "./billing-mode-seed-test-helpers.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

const LEGACY_SESSION_ID = "s-legacy-unknown";
const LEGACY_COST_USD = 1.25;

const WINDOW_START = "2026-05-31T00:00:00.000Z";
const WINDOW_END = "2026-06-02T00:00:00.000Z";

function seedLegacySession(db: BillingSeedDb): Promise<void> {
  return seedLegacyUnknownBillingSession(db, {
    artifactId: "art-legacy-branch",
    branchName: "feature/legacy",
    costUsd: LEGACY_COST_USD,
    identityKey: "ik-legacy-branch",
    linkId: "lnk-legacy",
    sessionId: LEGACY_SESSION_ID,
  });
}

const TOKEN_ONLY_COST_USD = 0.75;

function seedTokenOnlyUsageRow(db: BillingSeedDb): Promise<unknown> {
  return db.run(
    `INSERT INTO token_usage
       (session_id, model, input_tokens, output_tokens, cache_read_tokens,
        cache_write_tokens, cost_usd_estimated)
     VALUES ($1, 'gpt-4o-mini', 40, 20, 0, 0, $2)`,
    LEGACY_SESSION_ID,
    TOKEN_ONLY_COST_USD
  );
}

test("ISS-4878: getSessionLedger buckets a never-re-imported `unknown` row as subscription", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4878-ledger-"));
  const db = await openTestDb(dir);
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacySession(db);

    const [stored] = await db.prisma.client.$queryRawUnsafe<
      { billing_mode: string | null }[]
    >("SELECT billing_mode FROM sessions WHERE id = $1", LEGACY_SESSION_ID);
    assert.equal(stored.billing_mode, "unknown");

    const loaded = await db.syncSource.loadUsageSessions([LEGACY_SESSION_ID]);
    assert.equal(loaded.length, 1);

    assert.equal(
      loaded[0].billingMode,
      BILLING_SEED_RESOLVED_MODE,
      "the Sessions path must re-resolve, not copy the raw column"
    );
    assert.equal(getSessionLedger(loaded[0]), "subscription");

    const summary = buildUsageSummary(loaded);
    assert.equal(summary.subscriptionEstimatedCost, LEGACY_COST_USD);
    assert.equal(
      summary.apiEstimatedCost,
      0,
      "subscription-covered spend must not fall into the API/unclassified ledger"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4878: branch usage buckets the same never-re-imported row as subscription", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4878-branch-"));
  const db = await openTestDb(dir);
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacySession(db);

    const usageRows = await readBranchUsageTokenRows(db.prisma);
    assert.equal(usageRows.length, 1);
    assert.equal(usageRows[0].billingMode, BILLING_SEED_RESOLVED_MODE);
    assert.equal(
      billingLedger(normalizeBillingMode(usageRows[0].billingMode)),
      "subscription",
      "the Branches usage aggregate must re-resolve the legacy column"
    );

    const eventRows = await readBranchUsageEventRows(db.prisma);
    assert.equal(eventRows.length, 1);
    assert.equal(
      billingLedger(normalizeBillingMode(eventRows[0].billingMode)),
      "subscription",
      "the Branches per-event producer must agree with the aggregate"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4878: Sessions, Branches, and the cloud payload agree on the same session", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4878-cross-"));
  const db = await openTestDb(dir);
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacySession(db);

    const [local] = await db.syncSource.loadUsageSessions([LEGACY_SESSION_ID]);
    const [synced] = await db.syncSource.loadSyncedSessions(
      [LEGACY_SESSION_ID],
      {
        attributionByCwd: new Map(),
        repoFullNameByPath: new Map(),
      }
    );
    const [branchRow] = await readBranchUsageTokenRows(db.prisma);

    assert.equal(local.billingMode, BILLING_SEED_RESOLVED_MODE);
    assert.equal(synced.billingMode, BILLING_SEED_RESOLVED_MODE);
    assert.equal(branchRow.billingMode, BILLING_SEED_RESOLVED_MODE);

    const localLedger = billingLedger(normalizeBillingMode(local.billingMode));
    assert.equal(localLedger, "subscription");
    assert.equal(
      billingLedger(normalizeBillingMode(branchRow.billingMode)),
      localLedger,
      "Branches must bucket the same session identically to Sessions"
    );

    assert.equal(local.billingMode, synced.billingMode);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4878: the DEFAULT Sessions usage request folds the legacy row into subscription through the O(grouped) aggregate", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4878-agg-"));
  const db = await openTestDb(dir);
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacySession(db);

    const source: AgentSessionSyncSource = db.syncSource;
    const { aggregateUsage } = source;
    assert.ok(
      typeof aggregateUsage === "function",
      "the SQLite sync source must expose aggregateUsage"
    );

    let aggregateCalls = 0;
    const instrumented: AgentSessionSyncSource = {
      ...source,
      aggregateUsage: (filters: AgentSessionUsageAggregateFilters) => {
        aggregateCalls += 1;
        return aggregateUsage(filters);
      },
    };

    const summary = await getSharedAgentSessionUsage(instrumented, {});

    assert.equal(
      aggregateCalls,
      1,
      "an unfiltered usage request must take the O(grouped) aggregate path"
    );
    assert.equal(summary.totalSessions, 1);
    assert.equal(summary.subscriptionEstimatedCost, LEGACY_COST_USD);
    assert.equal(
      summary.apiEstimatedCost,
      0,
      "subscription-covered spend must not fall into the API/unclassified ledger"
    );
    assert.equal(summary.totalEstimatedCost, LEGACY_COST_USD);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4878: getSharedBranchUsage buckets the legacy row as subscription on BOTH the all-time token path and the windowed event path", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4878-branch-usage-"));
  const db = await openTestDb(dir);
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacySession(db);
    await seedTokenOnlyUsageRow(db);

    const allTime = await getSharedBranchUsage(db, {});
    assert.equal(allTime.totalBranches, 1);
    assert.equal(
      allTime.subscriptionEstimatedCost,
      LEGACY_COST_USD + TOKEN_ONLY_COST_USD
    );
    assert.equal(
      allTime.apiEstimatedCost,
      0,
      "the all-time Branches rollup must not bucket subscription spend as API"
    );

    const windowed = await getSharedBranchUsage(db, {
      endDate: WINDOW_END,
      startDate: WINDOW_START,
    });
    assert.equal(windowed.totalBranches, 1);
    assert.equal(windowed.subscriptionEstimatedCost, LEGACY_COST_USD);
    assert.equal(
      windowed.apiEstimatedCost,
      0,
      "the windowed Branches rollup must not bucket subscription spend as API"
    );

    assert.notEqual(
      windowed.subscriptionEstimatedCost,
      allTime.subscriptionEstimatedCost,
      "the windowed read must resolve through the per-event producer"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
