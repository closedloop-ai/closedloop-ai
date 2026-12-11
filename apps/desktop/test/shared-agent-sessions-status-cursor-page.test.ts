import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  recentActivityAt,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("shared agent sessions status facet on the cursor page", () => {
  function activeAndInactiveSource() {
    return createFakeSource({
      cursorRows: [cursor("live-session"), cursor("ended-session")],
      sessions: {
        "live-session": session({
          id: "live-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
        "ended-session": session({
          id: "ended-session",
          status: "inactive",
          awaitingInputSince: null,
          endedAt: "2026-01-01T02:00:00.000Z",
        }),
      },
    });
  }

  test("a status-filtered list read is served by the SQL cursor page, not full-corpus hydration", async () => {
    const source = activeAndInactiveSource();

    const active = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.ACTIVE],
      sortBy: SessionListCursorSortKey.LastActivity,
    });

    assert.deepEqual(
      active.items.map((item) => item.id),
      ["live-session"]
    );
    const kinds = source.calls.map((call) => call.kind);
    assert.ok(
      kinds.includes("listSessionCursorPage"),
      "a status-filtered read must page in SQL"
    );
    assert.ok(
      !kinds.includes("listAllSessionCursorRows"),
      "a status-filtered read must not hydrate the whole corpus"
    );
    const pageCall = source.calls.find(
      (call) => call.kind === "listSessionCursorPage"
    );
    assert.deepEqual(pageCall?.cursorPageRequest?.statuses, [
      SESSION_STATUS.ACTIVE,
    ]);
  });

  test("the single back-compat `status` param rides the cursor page too", async () => {
    const source = activeAndInactiveSource();

    const active = await getSharedAgentSessions(source, {
      status: SESSION_STATUS.ACTIVE,
      sortBy: SessionListCursorSortKey.LastActivity,
    });

    assert.deepEqual(
      active.items.map((item) => item.id),
      ["live-session"]
    );
    const pageCall = source.calls.find(
      (call) => call.kind === "listSessionCursorPage"
    );
    assert.deepEqual(pageCall?.cursorPageRequest?.statuses, [
      SESSION_STATUS.ACTIVE,
    ]);
  });

  test("an unfiltered read still pages in SQL while the parity gate is ON", async () => {
    const source = activeAndInactiveSource();

    await getSharedAgentSessions(source, {
      sortBy: SessionListCursorSortKey.LastActivity,
    });

    const kinds = source.calls.map((call) => call.kind);
    assert.ok(
      kinds.includes("listSessionCursorPage"),
      "an unfiltered read must still page in SQL under the gate"
    );
  });

  test("a row that leaves the facet between selection and hydration is dropped from the page", async () => {
    const base = createFakeSource({
      cursorRows: [cursor("transitioning-session"), cursor("live-session")],
      sessions: {
        "transitioning-session": session({
          id: "transitioning-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
        "live-session": session({
          id: "live-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
      },
    });
    const source: typeof base = {
      ...base,
      async loadSyncedSessions(ids, cache, options) {
        const loaded = await base.loadSyncedSessions(ids, cache, options);
        return loaded.map((item) =>
          item.externalSessionId === "transitioning-session"
            ? session({
                id: "transitioning-session",
                status: "inactive",
                awaitingInputSince: null,
                endedAt: new Date().toISOString(),
              })
            : item
        );
      },
    };

    const active = await getSharedAgentSessions(source, {
      statuses: [SESSION_STATUS.ACTIVE],
      sortBy: SessionListCursorSortKey.LastActivity,
    });

    assert.deepEqual(
      active.items.map((item) => item.id),
      ["live-session"]
    );
    assert.ok(
      !active.items.some((item) => item.status === SESSION_STATUS.INACTIVE),
      "no row may render a status the active filter excludes"
    );
  });
});
