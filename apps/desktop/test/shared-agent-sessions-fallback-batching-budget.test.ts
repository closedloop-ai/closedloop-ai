import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { SessionCursorRow } from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_HYDRATION_WINDOW } from "../src/main/session/session-hydration-window.js";
import { getSharedAgentSessionUsage } from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

const MULTI_WINDOW_CORPUS = SESSION_HYDRATION_WINDOW * 2 + 25;

const SINGLE_WINDOW_CORPUS = 500;

function expectedHydrationRoundTrips(rows: number): number {
  return Math.ceil(rows / SESSION_HYDRATION_WINDOW);
}

function buildMatchingCorpus(size: number): {
  cursorRows: SessionCursorRow[];
  sessions: Record<string, SyncedAgentSession>;
} {
  const cursorRows: SessionCursorRow[] = [];
  const sessions: Record<string, SyncedAgentSession> = {};
  for (let index = 0; index < size; index++) {
    const id = `match-${String(index).padStart(6, "0")}`;
    cursorRows.push(cursor(id));
    sessions[id] = session({ id, cwd: `/tmp/match/${id}` });
  }
  return { cursorRows, sessions };
}

async function readUsageOverFallback(size: number) {
  const source = createFakeSource(buildMatchingCorpus(size));
  const usage = await getSharedAgentSessionUsage(source, { search: "match" });
  const hydrations = source.calls.filter(
    (call) => call.kind === "loadSyncedSessions"
  );
  const idEnumerations = source.calls.filter(
    (call) => call.kind === "listAllSessionCursorRows"
  );
  return { usage, hydrations, idEnumerations };
}

describe("ISS-9763 — fallback per-window batching budget", () => {
  test("pays one hydration round trip per window, not per row", async () => {
    const { usage, hydrations, idEnumerations } =
      await readUsageOverFallback(MULTI_WINDOW_CORPUS);

    assert.equal(
      hydrations.length,
      expectedHydrationRoundTrips(MULTI_WINDOW_CORPUS)
    );

    const carried = hydrations.map((call) => call.ids?.length ?? 0);
    const [...allTrips] = carried;
    const lastTrip = allTrips.pop();
    for (const trip of allTrips) {
      assert.equal(trip, SESSION_HYDRATION_WINDOW);
    }
    assert.equal(lastTrip, MULTI_WINDOW_CORPUS % SESSION_HYDRATION_WINDOW);

    assert.equal(idEnumerations.length, 1);

    assert.equal(usage.totalSessions, MULTI_WINDOW_CORPUS);
    assert.equal(
      carried.reduce((total, trip) => total + trip, 0),
      MULTI_WINDOW_CORPUS
    );
  });

  test("the same formula yields a single trip inside one window", async () => {
    const { usage, hydrations } =
      await readUsageOverFallback(SINGLE_WINDOW_CORPUS);

    assert.equal(
      hydrations.length,
      expectedHydrationRoundTrips(SINGLE_WINDOW_CORPUS)
    );
    assert.equal(hydrations[0]?.ids?.length, SINGLE_WINDOW_CORPUS);
    assert.equal(usage.totalSessions, SINGLE_WINDOW_CORPUS);

    assert.notEqual(
      expectedHydrationRoundTrips(SINGLE_WINDOW_CORPUS),
      expectedHydrationRoundTrips(MULTI_WINDOW_CORPUS)
    );
  });
});
