import assert from "node:assert/strict";
import { DISPLAYED_STATUS_PARITY_CASES } from "@repo/api/src/agent-session-displayed-status-parity.test-fixtures";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  createFakeSource,
  cursor,
  parityCaseActivityAt,
  parityCaseEndedAt,
  recentActivityAt,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("shared agent sessions status facet", () => {
  test("normalizes desktop-local status aliases for shared status filters", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("error-session"),
        cursor("running-session"),
        cursor("awaiting-running-session"),
        cursor("awaiting-ended-session"),
        cursor("completed-session"),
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
          lastActivityAt: recentActivityAt(),
        }),
        "awaiting-ended-session": session({
          id: "awaiting-ended-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: "2026-01-01T02:00:00.000Z",
          lastActivityAt: recentActivityAt(),
        }),
        "running-session": session({
          id: "running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
      },
    });

    const failed = await getSharedAgentSessions(source, { status: "failed" });
    const error = await getSharedAgentSessions(source, { status: "error" });
    const active = await getSharedAgentSessions(source, { status: "active" });
    const waiting = await getSharedAgentSessions(source, { status: "waiting" });

    assert.deepEqual(
      failed.items.map((item) => item.id),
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
        ["awaiting-ended-session", "active"],
      ]
    );
    assert.deepEqual(
      waiting.items.map((item) => item.id),
      []
    );
  });

  test("displayed-status parity: row status, sort group, and facet agree (ISS-4556 / ISS-4559)", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("awaiting-running-session"),
        cursor("awaiting-ended-session"),
        cursor("running-session"),
      ],
      sessions: {
        "awaiting-running-session": session({
          id: "awaiting-running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
        "awaiting-ended-session": session({
          id: "awaiting-ended-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: "2026-01-01T01:30:00.000Z",
          endedAt: "2026-01-01T02:00:00.000Z",
          lastActivityAt: recentActivityAt(),
        }),
        "running-session": session({
          id: "running-session",
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: null,
          endedAt: null,
          lastActivityAt: recentActivityAt(),
        }),
      },
    });

    const all = await getSharedAgentSessions(source, {});
    const active = await getSharedAgentSessions(source, { status: "active" });
    const waiting = await getSharedAgentSessions(source, {
      status: "waiting",
    });

    assert.deepEqual(
      all.items.map((item) => [item.id, item.status]).sort(),
      [
        ["awaiting-ended-session", "active"],
        ["awaiting-running-session", "active"],
        ["running-session", "active"],
      ].sort()
    );

    assert.deepEqual(active.items.map((item) => item.id).sort(), [
      "awaiting-ended-session",
      "awaiting-running-session",
      "running-session",
    ]);
    assert.deepEqual(
      waiting.items.map((item) => item.id),
      []
    );

    const sorted = await getSharedAgentSessions(source, {
      sortBy: "status",
      sortDir: "asc",
    });
    assert.deepEqual(
      sorted.items.map((item) => item.status),
      ["active", "active", "active"]
    );
  });

  test("displayed-status parity matches the shared cross-surface oracle (ISS-4556 / ISS-4559)", async () => {
    for (const parityCase of DISPLAYED_STATUS_PARITY_CASES) {
      const parityActivityAt = parityCaseActivityAt(parityCase);
      const source = createFakeSource({
        cursorRows: [cursor("parity-session")],
        sessions: {
          "parity-session": session({
            id: "parity-session",
            status: parityCase.rawStatus,
            awaitingInputSince: parityCase.awaitingInput
              ? "2026-01-01T01:30:00.000Z"
              : null,
            endedAt: parityCaseEndedAt(parityCase),
            endsWithError: null,
            lastActivityAt: parityActivityAt,
          }),
        },
      });

      const all = await getSharedAgentSessions(source, {});
      assert.deepEqual(
        all.items.map((item) => item.status),
        [parityCase.displayedStatus],
        `displayed status: ${parityCase.name}`
      );

      for (const [facet, expected] of [
        [SESSION_STATUS.ACTIVE, parityCase.matchedByActiveFacet],
        [SESSION_STATUS.INACTIVE, parityCase.matchedByInactiveFacet],
        [SESSION_STATUS.ERROR, parityCase.matchedByErrorFacet],
        [parityCase.rawStatus, parityCase.matchedByRawStatusFacet],
      ] as const) {
        const filtered = await getSharedAgentSessions(source, {
          status: facet,
        });
        assert.equal(
          filtered.items.length === 1,
          expected,
          `${facet} facet: ${parityCase.name}`
        );
      }
    }
  });
});
