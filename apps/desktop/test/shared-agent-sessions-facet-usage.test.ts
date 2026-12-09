import assert from "node:assert/strict";
import { test } from "vitest";
import {
  applyFacetScopedCounts,
  isFacetDimensionFiltered,
  omitFacetDimension,
  SessionFacetDimension,
} from "../src/main/session/shared-agent-sessions-facet-usage.js";
import type {
  SharedAgentSessionsListRequest,
  SharedAgentSessionUsageSummary,
} from "../src/shared/shared-agent-sessions-contract.js";
import { emptySharedAgentSessionsUsageSummary } from "../src/shared/shared-agent-sessions-contract.js";

const OWNER_ID = "user_owner";
const HARNESS = "codex";

function readerReturningHarnesses(seen: SharedAgentSessionsListRequest[]) {
  return (request: SharedAgentSessionsListRequest) => {
    seen.push(request);
    const harnesses =
      request.harnesses === undefined
        ? ["codex", "claude"]
        : [...request.harnesses];
    const summary: SharedAgentSessionUsageSummary = {
      ...emptySharedAgentSessionsUsageSummary(),
      byHarness: harnesses.map((harness) => ({
        harness,
        sessionCount: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      })),
    };
    return Promise.resolve(summary);
  };
}

test("a filtered Harness facet lists the harnesses the user could switch to (ISS-5283)", async () => {
  const seen: SharedAgentSessionsListRequest[] = [];
  const fullyFiltered: SharedAgentSessionUsageSummary = {
    ...emptySharedAgentSessionsUsageSummary(),
    totalSessions: 7,
    byHarness: [
      {
        harness: HARNESS,
        sessionCount: 7,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
  };
  const request: SharedAgentSessionsListRequest = {
    startDate: "2026-01-01T00:00:00.000Z",
    harnesses: [HARNESS],
  };

  const scoped = await applyFacetScopedCounts(
    fullyFiltered,
    request,
    readerReturningHarnesses(seen)
  );

  assert.deepEqual(
    scoped.byHarness.map((entry) => entry.harness),
    ["codex", "claude"]
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].harnesses, undefined);
  assert.equal(seen[0].startDate, "2026-01-01T00:00:00.000Z");
  assert.equal(scoped.totalSessions, 7);
});

test("an unfiltered dimension issues no extra read and reuses the summary (ISS-5283)", async () => {
  const seen: SharedAgentSessionsListRequest[] = [];
  const summary = emptySharedAgentSessionsUsageSummary();

  const scoped = await applyFacetScopedCounts(
    summary,
    { startDate: "2026-01-01T00:00:00.000Z" },
    readerReturningHarnesses(seen)
  );

  assert.equal(scoped, summary);
  assert.equal(seen.length, 0);
});

test("only the filtered dimensions are re-read (ISS-5283)", async () => {
  const seen: SharedAgentSessionsListRequest[] = [];

  await applyFacetScopedCounts(
    emptySharedAgentSessionsUsageSummary(),
    { harnesses: [HARNESS], userIds: [OWNER_ID] },
    readerReturningHarnesses(seen)
  );

  assert.equal(seen.length, 2);
});

test("the legacy single-value harness field also counts as a filtered facet (ISS-5283)", () => {
  assert.equal(
    isFacetDimensionFiltered(
      { harness: HARNESS },
      SessionFacetDimension.Harness
    ),
    true
  );
  const relaxed = omitFacetDimension(
    { harness: HARNESS, harnesses: [HARNESS] },
    SessionFacetDimension.Harness
  );
  assert.equal(relaxed.harness, undefined);
  assert.equal(relaxed.harnesses, undefined);
});

test("the Owner facet lifts `userIds` but never the pinned `userId` scope (ISS-5283)", () => {
  const relaxed = omitFacetDimension(
    { userId: "scoped_user", userIds: [OWNER_ID] },
    SessionFacetDimension.Owner
  );
  assert.equal(relaxed.userIds, undefined);
  assert.equal(relaxed.userId, "scoped_user");
});
