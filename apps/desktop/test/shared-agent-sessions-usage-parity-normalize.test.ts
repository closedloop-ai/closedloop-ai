import assert from "node:assert/strict";
import type { AgentSessionCostSplitFields } from "@repo/api/src/types/agent-session-cost-split";
import { test } from "vitest";
import { emptySharedAgentSessionsUsageSummary } from "../src/shared/shared-agent-sessions-contract.js";
import {
  COST_SPLIT_FIELDS,
  normalizeUsage,
} from "./shared-agent-sessions-usage-parity-normalize.js";

test("every contract cost field is epsilon-normalized by the parity helper (ISS-4773)", () => {
  const base = emptySharedAgentSessionsUsageSummary();

  for (const field of Object.keys(
    COST_SPLIT_FIELDS
  ) as (keyof AgentSessionCostSplitFields)[]) {
    const drifted = normalizeUsage({
      ...base,
      [field]: 0.027_442_499_999_999_998,
    });
    const clean = normalizeUsage({ ...base, [field]: 0.027_442_5 });

    assert.deepEqual(
      drifted,
      clean,
      `${field} must be epsilon-normalized, or 1-ULP fold-order drift fails parity`
    );
  }
});

test("the parity helper still fails on a difference of one cent (ISS-4773)", () => {
  const base = emptySharedAgentSessionsUsageSummary();

  assert.notDeepEqual(
    normalizeUsage({ ...base, apiEstimatedCost: 1.0 }),
    normalizeUsage({ ...base, apiEstimatedCost: 1.01 })
  );
});
