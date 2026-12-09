import assert from "node:assert/strict";
import {
  BranchCostCompleteness,
  BranchCostCompletenessReason,
} from "@repo/api/src/types/branch-usage";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { test, vi } from "vitest";
import { getSharedBranchUsage } from "../src/main/branch/shared-branches-api.js";
import {
  readBranchSessionTokenRowsForBranch,
  readBranchTokenAggregateRows,
  readBranchUsageTokenRows,
} from "../src/main/database/branch-reads.js";
import { seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

const OVER_SAFE_INTEGER_TOKEN_LITERAL = "9223372036854775807";

test("FEA-4280: an out-of-range stored token counter degrades to 0 instead of throwing (real libSQL)", async () => {
  await withAcDb(async (db) => {
    const s = seeder(db);
    const branchA = await s.branch({ branch: "feature/overflow" });
    await s.session("sBad");
    await s.link({
      session: "sBad",
      artifactId: branchA,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
    });
    await db.run(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd_estimated)
       VALUES ('sBad', 'm1', ${OVER_SAFE_INTEGER_TOKEN_LITERAL}, 100, 10, 5, 1)`
    );
    await db.run(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens, cost_usd_estimated,
          source_identity, cost_summary)
       VALUES ('sBad', 'm1', '2026-06-01T00:30:00.000Z',
               ${OVER_SAFE_INTEGER_TOKEN_LITERAL}, 100, 10, 5, 1, $1, $2)`,
      JSON.stringify({
        availability: TokenSourceIdentityAvailability.Available,
        scheme: "overflow-test",
        sourceRecordIds: ["overflow-event"],
      }),
      JSON.stringify({
        completeness: TokenCostCompleteness.Complete,
        subtotalUsd: 1,
        lanes: [{ basis: TokenCostBasis.ApiEstimated, subtotalUsd: 1 }],
      })
    );
    const branchB = await s.branch({ branch: "feature/valid" });
    await s.session("sGood");
    await s.link({
      session: "sGood",
      artifactId: branchB,
      method: "git_push",
      relation: ArtifactRefRelation.Created,
    });
    await s.tokens("sGood", 300);

    const usage = await readBranchUsageTokenRows(db.prisma);
    const bad = usage.find((r) => r.sessionId === "sBad");
    assert.ok(bad, "the overflow session still appears in the usage batch");
    assert.equal(bad.inputTokens, 0, "out-of-range input clamps to 0");
    assert.equal(bad.outputTokens, 100, "sibling valid columns are unaffected");
    assert.equal(bad.cacheReadTokens, 10);
    assert.equal(bad.cacheWriteTokens, 5);
    const good = usage.find((r) => r.sessionId === "sGood");
    assert.equal(good?.inputTokens, 300, "the valid session renders in full");

    const agg = await readBranchTokenAggregateRows(db.prisma);
    const aggBad = agg.find((r) => r.branchName === "feature/overflow");
    assert.equal(aggBad?.inputTokens, 0, "overflow SUM degrades to 0");
    const aggGood = agg.find((r) => r.branchName === "feature/valid");
    assert.equal(aggGood?.inputTokens, 300, "valid branch total is exact");

    const detail = await readBranchSessionTokenRowsForBranch(db.prisma, {
      repoFullName: "acme/web",
      branchName: "feature/overflow",
    });
    const detailBad = detail.find((r) => r.sessionId === "sBad");
    assert.equal(detailBad?.inputTokens, 0, "detail SUM degrades to 0");
    assert.equal(
      detailBad?.outputTokens,
      100,
      "detail valid columns unaffected"
    );

    const summary = await getSharedBranchUsage(db);
    assert.deepEqual(summary.costCompleteness, {
      completeness: BranchCostCompleteness.Partial,
      reason: BranchCostCompletenessReason.Malformed,
      subtotalUsd: 1,
      lanes: { subscriptionEquivalentCost: 0, apiEstimatedCost: 1 },
    });
  });
});
