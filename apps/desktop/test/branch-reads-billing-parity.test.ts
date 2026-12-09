import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  readBranchUsageEventRows,
  readBranchUsageTokenRows,
} from "../src/main/database/branch-reads.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  BILLING_SEED_RESOLVED_MODE,
  BILLING_SEED_T0,
  seedLegacyUnknownBillingSession,
} from "./billing-mode-seed-test-helpers.js";

const T0 = BILLING_SEED_T0;

test("ISS-4869: branch usage reads re-resolve a legacy `unknown` billing mode", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "branch-billing-parity-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "unknown",
    emit: () => undefined,
    now: () => T0,
  });
  try {
    await db.whenBootMaintenanceSettled();
    await seedLegacyUnknownBillingSession(db, {
      artifactId: "art-b",
      branchName: "feature/x",
      identityKey: "ik-branch",
      linkId: "lnk-1",
      sessionId: "bs-legacy",
    });

    const usage = await readBranchUsageTokenRows(db.prisma);
    assert.equal(usage.length, 1);
    assert.equal(
      usage[0].billingMode,
      BILLING_SEED_RESOLVED_MODE,
      "branch usage row must re-resolve, not copy the raw column"
    );

    const events = await readBranchUsageEventRows(db.prisma);
    assert.equal(events.length, 1);
    assert.equal(
      events[0].billingMode,
      BILLING_SEED_RESOLVED_MODE,
      "branch event row must resolve identically to the aggregate row"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
