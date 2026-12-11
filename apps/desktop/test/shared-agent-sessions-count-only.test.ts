import assert from "node:assert/strict";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import { describe, test } from "vitest";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

describe("getSharedAgentSessions count-only reads (FEA-4142)", () => {
  test("answers the badge count via countSessions without hydrating rows", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      countSessions: () => 7,
    });

    const executions: string[] = [];
    const response = await getSharedAgentSessions(
      source,
      {
        statuses: ["completed"],
        completedAfter: "2026-03-12T00:00:00.000Z",
        limit: 1,
        countOnly: true,
      },
      { onQueryExecution: (execution) => executions.push(execution) }
    );

    assert.equal(response.total, 7);
    assert.deepEqual(response.items, []);
    assert.equal(response.idleCount, 0);
    assert.equal(response.viewerScope, "self");
    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["countSessions"]
    );
    assert.deepEqual(source.calls[0]?.countFilters, {
      dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
      statuses: ["completed"],
      completedAfter: "2026-03-12T00:00:00.000Z",
    });
    assert.deepEqual(executions, [ListQueryExecution.Count]);
  });

  test("does not take the COUNT fast path when a search makes the query non-count-expressible", async () => {
    const matching = session({ id: "session-a" });
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      sessions: {
        "session-a": {
          ...matching,
          branch: "needle",
        },
        "session-b": session({ id: "session-b" }),
      },
      countSessions: () => {
        throw new Error("countSessions should be bypassed");
      },
    });

    const executions: string[] = [];
    const response = await getSharedAgentSessions(
      source,
      {
        statuses: ["completed"],
        search: "needle",
        countOnly: true,
      },
      { onQueryExecution: (execution) => executions.push(execution) }
    );

    assert.ok(!source.calls.some((call) => call.kind === "countSessions"));
    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listSessionCursorPage", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[1]?.ids, ["session-a"]);
    assert.equal(response.total, 1);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["session-a"]
    );
    assert.deepEqual(executions, [ListQueryExecution.CursorPage]);
    assert.equal(response.viewerScope, "self");
  });

  test("ignores the hint (hydrates) when the source has no countSessions delegate", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
    });

    const response = await getSharedAgentSessions(source, {
      statuses: ["completed"],
      completedAfter: "2026-03-12T00:00:00.000Z",
      countOnly: true,
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listAllSessionCursorRows", "loadSyncedSessions"]
    );
    assert.equal(response.viewerScope, "self");
  });
});
