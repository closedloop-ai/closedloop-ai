import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  type SessionCursorRow,
  SessionListCursorSortKey,
} from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { SESSION_HYDRATION_WINDOW } from "../src/main/session/session-hydration-window.js";
import {
  getSharedAgentSessions,
  getSharedAgentSessionUsage,
} from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  session,
  usageAggregate,
} from "./shared-agent-sessions-test-helpers.js";

const SESSIONS_VIEW_WINDOW_START = "2026-04-01T00:00:00.000Z";
const SESSIONS_VIEW_WINDOW_END = "2026-06-30T23:59:59.999Z";
const IN_WINDOW_UPDATED_AT = "2026-05-01T00:00:00.000Z";
const BEFORE_WINDOW_UPDATED_AT = "2026-01-15T00:00:00.000Z";
const SESSIONS_VIEW_PAGE_SIZE = 50;

function windowedSession(
  id: string,
  repositoryFullName: string,
  at: string
): SyncedAgentSession {
  return session({
    id,
    repositoryFullName,
    updatedAt: at,
    startedAt: at,
    lastActivityAt: at,
  });
}

function sessionsViewListRequest(repositories: readonly string[]) {
  return {
    repositories,
    startDate: SESSIONS_VIEW_WINDOW_START,
    endDate: SESSIONS_VIEW_WINDOW_END,
    sortBy: SessionListCursorSortKey.LastActivity,
    sortDir: "desc",
    limit: SESSIONS_VIEW_PAGE_SIZE,
    offset: 0,
  } as const;
}

describe("Sessions Repository facet ↔ filter population", () => {
  function createOverCapRepoSource(
    repositoryFullName: string,
    inWindow: number,
    beforeWindow: number
  ): ReturnType<typeof createFakeSource> {
    const sessions: Record<string, SyncedAgentSession> = {};
    const cursorRows: SessionCursorRow[] = [];
    const push = (id: string, updatedAt: string) => {
      sessions[id] = windowedSession(id, repositoryFullName, updatedAt);
      cursorRows.push(cursor(id, updatedAt));
    };
    for (let index = 0; index < inWindow; index++) {
      push(`in-${String(index).padStart(6, "0")}`, IN_WINDOW_UPDATED_AT);
    }
    for (let index = 0; index < beforeWindow; index++) {
      push(`out-${String(index).padStart(6, "0")}`, BEFORE_WINDOW_UPDATED_AT);
    }
    return createFakeSource({
      cursorRows,
      sessions,
      aggregateUsage: () =>
        usageAggregate({
          totalSessions: inWindow,
          repoSessionCounts: [{ repositoryFullName, sessionCount: inWindow }],
        }),
    });
  }

  test("the production request shape — bounded window + lastActivity sort — reaches the same population the facet counts (ISS-4558)", async () => {
    const targetRepo = "closedloop-ai/over-cap";
    const inWindow = SESSION_HYDRATION_WINDOW + 50;
    const beforeWindow = 25;
    const source = createOverCapRepoSource(targetRepo, inWindow, beforeWindow);

    const facet = await getSharedAgentSessionUsage(source, {
      startDate: SESSIONS_VIEW_WINDOW_START,
      endDate: SESSIONS_VIEW_WINDOW_END,
    });
    const advertised = facet.byRepository.find(
      (entry) => entry.repositoryFullName === targetRepo
    );
    assert.ok(advertised, "the Repository facet must offer the seeded repo");

    const filtered = await getSharedAgentSessions(
      source,
      sessionsViewListRequest([targetRepo])
    );

    assert.equal(
      filtered.total,
      advertised.sessionCount,
      `Repository facet advertised ${advertised.sessionCount} sessions for ${targetRepo}, but selecting it returned a total of ${filtered.total} — the facet and the filter are counting different populations`
    );
    assert.equal(
      filtered.total,
      inWindow,
      `the repo-filtered total must cover exactly the ${inWindow} in-window sessions, not the ${inWindow + beforeWindow} the repo owns overall`
    );
  });

  test("the window and sort are pushed into the pre-hydration repository read (ISS-4558)", async () => {
    const targetRepo = "closedloop-ai/over-cap";
    const source = createOverCapRepoSource(targetRepo, 10, 5);

    await getSharedAgentSessions(source, sessionsViewListRequest([targetRepo]));

    const scoped = source.calls.find(
      (call) => call.kind === "listRepositoryScopedSessionIds"
    );
    assert.ok(scoped, "the repo-filtered read must resolve ids pre-hydration");
    assert.equal(
      scoped.repositoryScope?.sortBy,
      SessionListCursorSortKey.LastActivity
    );
    assert.equal(scoped.repositoryScope?.sortDir, "desc");
    assert.equal(
      scoped.repositoryScope?.startDate?.toISOString(),
      SESSIONS_VIEW_WINDOW_START
    );
    assert.equal(
      scoped.repositoryScope?.endDate?.toISOString(),
      SESSIONS_VIEW_WINDOW_END
    );
  });

  test("a source that cannot resolve repositories pre-hydration still filters (ISS-4558)", async () => {
    const targetRepo = "closedloop-ai/target";
    const otherRepo = "closedloop-ai/other";
    const source = createFakeSource({
      cursorRows: [
        cursor("a", IN_WINDOW_UPDATED_AT),
        cursor("b", IN_WINDOW_UPDATED_AT),
        cursor("c", IN_WINDOW_UPDATED_AT),
      ],
      sessions: {
        a: windowedSession("a", targetRepo, IN_WINDOW_UPDATED_AT),
        b: windowedSession("b", otherRepo, IN_WINDOW_UPDATED_AT),
        c: windowedSession("c", targetRepo, IN_WINDOW_UPDATED_AT),
      },
    });
    Reflect.deleteProperty(source, "listRepositoryScopedSessionIds");

    const filtered = await getSharedAgentSessions(
      source,
      sessionsViewListRequest([targetRepo])
    );

    assert.deepEqual(
      filtered.items.map((item) => item.id).sort(),
      ["a", "c"],
      "the repository filter must still narrow on a source without the pre-hydration read"
    );
    assert.equal(filtered.total, 2);
  });

  test("a repo filter that falls back hydrates the matched set in bounded windows (ISS-6895)", async () => {
    const targetRepo = "closedloop-ai/over-cap";
    const matchedSessions = SESSION_HYDRATION_WINDOW + 50;
    const source = createOverCapRepoSource(targetRepo, matchedSessions, 0);

    await getSharedAgentSessions(source, {
      ...sessionsViewListRequest([targetRepo]),
      harness: "claude",
    });

    const loadCalls = source.calls.filter(
      (call) => call.kind === "loadSyncedSessions"
    );
    for (const call of loadCalls) {
      assert.ok(
        (call.ids?.length ?? 0) <= SESSION_HYDRATION_WINDOW,
        `a hydration call carried ${call.ids?.length} ids, above the ${SESSION_HYDRATION_WINDOW} residency ceiling`
      );
    }
    const hydratedIds = loadCalls.flatMap((call) => call.ids ?? []);
    assert.equal(
      new Set(hydratedIds).size,
      matchedSessions,
      "every matched session must be hydrated across the windows — a dropped tail is the ISS-6895 defect"
    );
  });

  test("an honest over-cap total does not reopen uncapped hydration (FEA-4286)", async () => {
    const targetRepo = "closedloop-ai/over-cap";
    const source = createOverCapRepoSource(
      targetRepo,
      SESSION_HYDRATION_WINDOW + 50,
      25
    );

    await getSharedAgentSessions(source, sessionsViewListRequest([targetRepo]));

    for (const call of source.calls) {
      if (call.kind !== "loadSyncedSessions") {
        continue;
      }
      assert.ok(
        (call.ids?.length ?? 0) <= SESSION_HYDRATION_WINDOW,
        `repo-filtered hydration loaded ${call.ids?.length} sessions, above the ${SESSION_HYDRATION_WINDOW} ceiling`
      );
    }
  });
});
