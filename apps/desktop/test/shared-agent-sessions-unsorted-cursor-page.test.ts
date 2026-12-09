import assert from "node:assert/strict";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import { getSharedAgentSessionsPageData } from "../src/main/session/shared-agent-sessions-page-data.js";
import {
  createFakeSource,
  cursor,
  session,
  usageAggregate,
} from "./shared-agent-sessions-test-helpers.js";

describe("an unsorted sessions list read pages in SQL", () => {
  function threeSessionSource() {
    return createFakeSource({
      cursorRows: [cursor("newest"), cursor("middle"), cursor("oldest")],
      sessions: {
        newest: session({ id: "newest" }),
        middle: session({ id: "middle" }),
        oldest: session({ id: "oldest" }),
      },
    });
  }

  test("a request with no sortBy is served by the cursor page, not full-corpus hydration", async () => {
    const source = threeSessionSource();
    const executions: string[] = [];

    const result = await getSharedAgentSessions(
      source,
      {
        quality: "all",
        limit: 2,
      },
      { onQueryExecution: (execution) => executions.push(execution) }
    );

    assert.deepEqual(
      result.items.map((item) => item.id),
      ["newest", "middle"]
    );
    const kinds = source.calls.map((call) => call.kind);
    assert.ok(
      kinds.includes("listSessionCursorPage"),
      "an unsorted read must page in SQL"
    );
    assert.ok(
      !kinds.includes("listAllSessionCursorRows"),
      "an unsorted read must not resolve the whole corpus"
    );
    assert.deepEqual(executions, [ListQueryExecution.CursorPage]);
  });

  test("the cursor request asks for the natural `updated` order, descending", async () => {
    const source = threeSessionSource();

    await getSharedAgentSessions(source, { quality: "all", limit: 2 });

    const pageCall = source.calls.find(
      (call) => call.kind === "listSessionCursorPage"
    );
    assert.equal(
      pageCall?.cursorPageRequest?.sortBy,
      SessionListCursorSortKey.Updated
    );
    assert.equal(pageCall?.cursorPageRequest?.sortDir, "desc");
  });

  test("an explicit sortDir on a sortless request does not flip the cursor order", async () => {
    const source = threeSessionSource();

    await getSharedAgentSessions(source, {
      quality: "all",
      limit: 2,
      sortDir: "asc",
    });

    const pageCall = source.calls.find(
      (call) => call.kind === "listSessionCursorPage"
    );
    assert.equal(pageCall?.cursorPageRequest?.sortDir, "desc");
  });

  test("only the visible page is hydrated, never the whole corpus", async () => {
    const source = threeSessionSource();

    await getSharedAgentSessions(source, { quality: "all", limit: 2 });

    const hydrations = source.calls.filter(
      (call) => call.kind === "loadSyncedSessions"
    );
    assert.equal(hydrations.length, 1);
    assert.deepEqual(hydrations[0]?.ids, ["newest", "middle"]);
  });

  test("a sortless read carrying a Status facet still pages in SQL, with the facet", async () => {
    const source = threeSessionSource();

    await getSharedAgentSessions(source, {
      quality: "all",
      limit: 2,
      statuses: [SESSION_STATUS.INACTIVE],
    });

    const pageCall = source.calls.find(
      (call) => call.kind === "listSessionCursorPage"
    );
    assert.equal(
      pageCall?.cursorPageRequest?.sortBy,
      SessionListCursorSortKey.Updated
    );
    assert.deepEqual(pageCall?.cursorPageRequest?.statuses, [
      SESSION_STATUS.INACTIVE,
    ]);
    assert.ok(
      !source.calls.some((call) => call.kind === "listAllSessionCursorRows"),
      "a sortless facet read must not fall back to the whole corpus"
    );
  });

  test("a sortless search applies its window before cursor paging and hydration", async () => {
    const inside = session({
      id: "newest",
      lastActivityAt: "2026-01-15T00:00:00.000Z",
    });
    const outside = session({
      id: "middle",
      lastActivityAt: "2026-03-01T00:00:00.000Z",
    });
    const source = createFakeSource({
      cursorRows: [
        cursor("middle", "2026-03-01T00:00:00.000Z"),
        cursor("newest", "2026-01-15T00:00:00.000Z"),
        cursor("oldest", "2026-01-01T00:00:00.000Z"),
      ],
      sessions: {
        newest: {
          ...inside,
          branch: "needle",
        },
        middle: {
          ...outside,
          branch: "needle",
        },
        oldest: session({
          id: "oldest",
          lastActivityAt: "2026-01-01T00:00:00.000Z",
        }),
      },
    });
    const executions: string[] = [];

    const result = await getSharedAgentSessions(
      source,
      {
        quality: "all",
        limit: 2,
        startDate: "2025-12-01T00:00:00.000Z",
        endDate: "2026-02-01T00:00:00.000Z",
        search: "needle",
      },
      { onQueryExecution: (execution) => executions.push(execution) }
    );

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listSessionCursorPage", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[1]?.ids, ["newest"]);
    assert.deepEqual(
      result.items.map((item) => item.id),
      ["newest"]
    );
    assert.equal(result.total, 1);
    assert.deepEqual(executions, [ListQueryExecution.CursorPage]);
  });

  test("an unfiltered paginated read loads only the requested page", async () => {
    const source = createFakeSource({
      cursorRows: [
        cursor("session-a"),
        cursor("session-b"),
        cursor("session-c"),
        cursor("session-d"),
      ],
      sessions: {
        "session-a": session({ id: "session-a" }),
        "session-b": session({ id: "session-b" }),
        "session-c": session({ id: "session-c" }),
        "session-d": session({ id: "session-d" }),
      },
    });

    const response = await getSharedAgentSessions(source, {
      quality: "all",
      limit: 2,
      offset: 1,
    });

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      ["listSessionCursorPage", "loadSyncedSessions"]
    );
    assert.deepEqual(source.calls[1]?.ids, ["session-b", "session-c"]);
    assert.equal(response.total, 4);
    assert.deepEqual(
      response.items.map((item) => item.id),
      ["session-b", "session-c"]
    );
  });

  test("a sort the cursor SQL has no column for still takes the hydrated fallback", async () => {
    const source = threeSessionSource();
    const executions: string[] = [];

    await getSharedAgentSessions(
      source,
      {
        quality: "all",
        limit: 2,
        sortBy: "cost",
      },
      { onQueryExecution: (execution) => executions.push(execution) }
    );

    const kinds = source.calls.map((call) => call.kind);
    assert.ok(
      !kinds.includes("listSessionCursorPage"),
      "a non-cursor sort column has no SQL page to ride"
    );
    assert.ok(
      kinds.includes("listAllSessionCursorRows"),
      "a non-cursor sort column keeps the hydrated fallback that can apply it"
    );
    assert.deepEqual(executions, [ListQueryExecution.HydratedFallback]);
  });

  test("the combined pageData read — the soak harness's own probe shape — pages in SQL", async () => {
    const source = createFakeSource({
      cursorRows: [cursor("newest"), cursor("middle"), cursor("oldest")],
      sessions: {
        newest: session({ id: "newest" }),
        middle: session({ id: "middle" }),
        oldest: session({ id: "oldest" }),
      },
      aggregateUsage: () =>
        Promise.resolve(usageAggregate({ totalSessions: 3 })),
    });

    const result = await getSharedAgentSessionsPageData(source, {
      quality: "all",
      limit: 2,
    });

    assert.deepEqual(
      result.list.items.map((item) => item.id),
      ["newest", "middle"]
    );
    assert.ok(
      !source.calls.some((call) => call.kind === "listAllSessionCursorRows"),
      "the combined page-data read must not resolve the whole corpus either"
    );
  });
});
