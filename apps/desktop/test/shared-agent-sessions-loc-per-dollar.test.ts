import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("shared agent sessions LOC/$ projection", () => {
  test("reports no ratio for a local-only session, because no merged LOC is knowable yet", async () => {
    const localSession = {
      ...session({ id: "session-local-only", status: "completed" }),
      linesAdded: 120,
      linesRemoved: 12,
    } satisfies SyncedAgentSession;
    const source = createFakeSource({
      cursorRows: [cursor("session-local-only")],
      sessions: { "session-local-only": localSession },
    });

    const detail = await getSharedAgentSessionDetail(
      source,
      "session-local-only"
    );

    assert.equal(detail?.linesAdded, 120);
    assert.equal(detail?.linesRemoved, 12);
    assert.equal(detail?.locPerDollar, null);
    assert.equal(detail?.kloc, null);
  });

  test("a large branch diff does not resurrect a numerator either", async () => {
    const mergedSession = {
      ...session({
        id: "session-merged-multi-pr",
        status: "completed",
      }),
      linesAdded: 50,
      linesRemoved: 6,
      branchDiffStats: {
        linesAdded: 3315,
        linesRemoved: 689,
        filesChanged: 88,
        source: "branch_fallback",
      },
    } satisfies SyncedAgentSession;
    const source = createFakeSource({
      cursorRows: [cursor("session-merged-multi-pr")],
      sessions: { "session-merged-multi-pr": mergedSession },
    });

    const detail = await getSharedAgentSessionDetail(
      source,
      "session-merged-multi-pr"
    );

    assert.equal(detail?.locPerDollar, null);
    assert.equal(detail?.kloc, null);
  });
});
