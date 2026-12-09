import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  recentActivityAt,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("desktop-local status filter matching", () => {
  test("matches canonical status values directly, and retired spellings not at all", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("error-session"),
        cursor("running-session"),
        cursor("awaiting-running-session"),
        cursor("awaiting-ended-session"),
        cursor("completed-session"),
        cursor("stale-session"),
      ],
      sessions: {
        "completed-session": session({
          id: "completed-session",
          status: "completed",
          awaitingInputSince: null,
        }),
        "error-session": session({
          id: "error-session",
          status: "error",
          awaitingInputSince: null,
        }),
        "awaiting-running-session": session({
          id: "awaiting-running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: null,
        }),
        "awaiting-ended-session": session({
          id: "awaiting-ended-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: "2026-01-01T02:00:00.000Z",
        }),
        "running-session": session({
          id: "running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
        "stale-session": session({
          id: "stale-session",
          status: "active",
          awaitingInputSince: null,
          endedAt: null,
        }),
      },
    });

    const failed = await getSharedAgentSessions(source, { status: "failed" });
    const running = await getSharedAgentSessions(source, { status: "running" });
    const error = await getSharedAgentSessions(source, { status: "error" });
    const active = await getSharedAgentSessions(source, { status: "active" });
    const stale = await getSharedAgentSessions(source, { status: "stale" });
    const inactive = await getSharedAgentSessions(source, {
      status: SESSION_STATUS.INACTIVE,
    });
    const waiting = await getSharedAgentSessions(source, { status: "waiting" });

    assert.deepEqual(
      failed.items.map((item) => item.id),
      []
    );
    assert.deepEqual(
      running.items.map((item) => item.id),
      []
    );
    assert.deepEqual(
      error.items.map((item) => [item.id, item.status]),
      [["error-session", "error"]]
    );
    assert.deepEqual(
      active.items.map((item) => [item.id, item.status]),
      [
        ["running-session", "active"],
        ["awaiting-running-session", "active"],
        ["awaiting-ended-session", SESSION_STATUS.ACTIVE],
        ["stale-session", "active"],
      ]
    );
    assert.deepEqual(
      stale.items.map((item) => item.id),
      []
    );
    assert.deepEqual(
      inactive.items.map((item) => item.id),
      []
    );
    assert.deepEqual(
      waiting.items.map((item) => item.id),
      []
    );
  });

  test("buckets a MALFORMED lastActivityAt the way the row is served", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("malformed-activity-session")],
      sessions: {
        "malformed-activity-session": session({
          id: "malformed-activity-session",
          status: SESSION_STATUS.ACTIVE,
          startedAt: recentActivityAt(),
          lastActivityAt: "not-a-date",
          awaitingInputSince: null,
          endedAt: null,
        }),
      },
    });

    const active = await getSharedAgentSessions(source, { status: "active" });
    const stale = await getSharedAgentSessions(source, { status: "stale" });
    const all = await getSharedAgentSessions(source, {});

    assert.deepEqual(
      all.items.map((item) => item.lastActivityAt?.toISOString()),
      [new Date(0).toISOString()]
    );
    assert.deepEqual(
      active.items.map((item) => item.id),
      ["malformed-activity-session"]
    );
    assert.deepEqual(
      stale.items.map((item) => item.id),
      []
    );
  });
});
