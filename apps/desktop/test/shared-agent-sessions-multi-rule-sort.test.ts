import assert from "node:assert/strict";
import { formatSessionSortRule } from "@repo/api/src/types/agent-session-sort";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { describe, test } from "vitest";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { listCursorSortFromQuery } from "../src/main/session/session-read-fast-paths.js";
import { LocalSessionSortColumn } from "../src/main/session/session-sort-columns.js";
import { sessionSortOrder } from "../src/main/session/session-working-set-sort.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  SharedAgentSessionsInputError,
  sanitizeQuery,
} from "../src/main/session/shared-agent-sessions-query.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

const TIED_HARNESS = "claude";
const REPO_ALPHA = "closedloop-ai/alpha";
const REPO_MARISOL = "closedloop-ai/marisol";
const REPO_ZULU = "closedloop-ai/zulu";
const INCOMING_ORDER = ["row-zulu", "row-alpha", "row-marisol"];
const REPO_ASCENDING_ORDER = ["row-alpha", "row-marisol", "row-zulu"];
const MULTI_RULE_REFUSAL_PATTERN = /ordered rules/;
const MALFORMED_RULE_PATTERN = /not a <column>:<dir> rule/;
const BAD_DIRECTION_PATTERN = /direction that is not asc or desc/;
const OVERSIZED_LIST_PATTERN = /carries more than \d+ entries/;
const NOT_A_LIST_PATTERN = /sorts is not a list/;
const UNSUPPORTED_COLUMN_PATTERN = /column the local session source cannot/;
const UNSUPPORTED_COLUMN = SessionListField.Assignee;
const DRIFT_LAST_ACTIVITY = "2026-01-01T03:00:00.000Z";

describe("desktop-local sessions source, multi-rule sorts", () => {
  test("breaks a tie on the primary rule by the second rule", async () => {
    const primaryOnly = await getSharedAgentSessions(tiedHarnessSource(), {
      sortBy: "harness",
      sortDir: "asc",
    });
    assert.deepEqual(ids(primaryOnly.items), INCOMING_ORDER);

    const twoRules = await getSharedAgentSessions(tiedHarnessSource(), {
      sortBy: "harness",
      sortDir: "asc",
      sorts: [
        formatSessionSortRule("harness", "asc"),
        formatSessionSortRule("repo", "asc"),
      ],
    });

    assert.deepEqual(ids(twoRules.items), REPO_ASCENDING_ORDER);
  });

  test("leaves a second rule to the hydrated comparator, off the cursor page", () => {
    const sortedBy = (sorts: string[]) =>
      listCursorSortFromQuery(
        sanitizeQuery({ sorts }, SESSIONS_SURFACE_DATE_WINDOW_FIELD)
      );

    assert.notEqual(sortedBy(["lastActivity:desc"]), null);
    assert.equal(sortedBy(["lastActivity:desc", "cost:asc"]), null);
  });

  test("refuses a third rule instead of ordering by the first two alone", async () => {
    await assert.rejects(
      () =>
        getSharedAgentSessions(tiedHarnessSource(), {
          sorts: [
            formatSessionSortRule("harness", "asc"),
            formatSessionSortRule("repo", "asc"),
            formatSessionSortRule("cost", "desc"),
          ],
        }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        MULTI_RULE_REFUSAL_PATTERN.test(error.message)
    );
  });

  test("orders by autonomy with unscored rows last in both directions", async () => {
    const source = createFakeSource({
      cursorRows: ["row-none", "row-low", "row-high"].map((id) => cursor(id)),
      sessions: {
        "row-none": session({ id: "row-none" }),
        "row-low": { ...session({ id: "row-low" }), autonomy: 20 },
        "row-high": { ...session({ id: "row-high" }), autonomy: 90 },
      },
    });
    const ordered = async (dir: "asc" | "desc") =>
      ids(
        (
          await getSharedAgentSessions(source, {
            sorts: [
              formatSessionSortRule(LocalSessionSortColumn.Autonomy, dir),
            ],
          })
        ).items
      );

    assert.deepEqual(await ordered("desc"), [
      "row-high",
      "row-low",
      "row-none",
    ]);
    assert.deepEqual(await ordered("asc"), ["row-low", "row-high", "row-none"]);
  });

  test("applies a single-rule sorts list rather than dropping it for the scalar pair", async () => {
    const response = await getSharedAgentSessions(tiedHarnessSource(), {
      sorts: [formatSessionSortRule("repo", "asc")],
    });

    assert.deepEqual(ids(response.items), REPO_ASCENDING_ORDER);
  });

  test("collapses a repeated column the way the cloud does instead of refusing it", async () => {
    const response = await getSharedAgentSessions(tiedHarnessSource(), {
      sorts: [
        formatSessionSortRule("repo", "asc"),
        formatSessionSortRule("repo", "desc"),
      ],
    });

    assert.deepEqual(ids(response.items), REPO_ASCENDING_ORDER);
  });

  test("refuses a malformed sorts entry instead of ordering by what parsed", async () => {
    await assert.rejects(
      () =>
        getSharedAgentSessions(tiedHarnessSource(), {
          sorts: [formatSessionSortRule("repo", "asc"), "repo"],
        }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        MALFORMED_RULE_PATTERN.test(error.message)
    );
  });

  test("refuses an empty or non-string sorts entry rather than filtering it out", async () => {
    for (const junk of ["", "   ", 42, null]) {
      await assert.rejects(
        () =>
          getSharedAgentSessions(tiedHarnessSource(), {
            sorts: [formatSessionSortRule("repo", "asc"), junk] as string[],
          }),
        (error: unknown) =>
          error instanceof SharedAgentSessionsInputError &&
          MALFORMED_RULE_PATTERN.test(error.message),
        `a sorts entry of ${JSON.stringify(junk)} was not refused`
      );
    }
  });

  test("refuses a sorts value that is not a list at all", async () => {
    await assert.rejects(
      () =>
        getSharedAgentSessions(tiedHarnessSource(), {
          sorts: formatSessionSortRule("repo", "asc") as unknown as string[],
        }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        NOT_A_LIST_PATTERN.test(error.message)
    );
  });

  test("refuses an oversized sorts list before parsing its entries", async () => {
    const entries = Array.from({ length: 64 }, (_, index) =>
      formatSessionSortRule(`column-${index}`, "asc")
    );

    await assert.rejects(
      () => getSharedAgentSessions(tiedHarnessSource(), { sorts: entries }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        OVERSIZED_LIST_PATTERN.test(error.message)
    );
  });

  test("refuses a sorts entry whose direction is neither asc nor desc", async () => {
    await assert.rejects(
      () =>
        getSharedAgentSessions(tiedHarnessSource(), {
          sorts: [formatSessionSortRule("repo", "ASC")],
        }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        BAD_DIRECTION_PATTERN.test(error.message)
    );
  });

  test("refuses a sorts entry naming a column this source cannot order by", async () => {
    await assert.rejects(
      () =>
        getSharedAgentSessions(tiedHarnessSource(), {
          sorts: [formatSessionSortRule(UNSUPPORTED_COLUMN, "asc")],
        }),
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        UNSUPPORTED_COLUMN_PATTERN.test(error.message)
    );
  });

  test("accepts every column in the closed set", () => {
    for (const column of Object.values(LocalSessionSortColumn)) {
      const sanitized = sanitizeQuery(
        { sorts: [formatSessionSortRule(column, "asc")] },
        SESSIONS_SURFACE_DATE_WINDOW_FIELD
      );

      assert.deepEqual(
        { sortBy: sanitized.sortBy, sortDir: sanitized.sortDir },
        { sortBy: column, sortDir: "asc" }
      );
    }
  });

  test("pins the closed set to the columns the comparator implements", () => {
    const row = session({
      id: "row-drift",
      lastActivityAt: DRIFT_LAST_ACTIVITY,
      repositoryFullName: REPO_ALPHA,
    });
    const startedKey = sessionSortOrder(
      sortedBy(LocalSessionSortColumn.Started)
    )?.keyFor(row);

    for (const column of Object.values(LocalSessionSortColumn)) {
      if (column !== LocalSessionSortColumn.Started) {
        assert.notDeepEqual(
          sessionSortOrder(sortedBy(column))?.keyFor(row),
          startedKey,
          `${column} is in the closed set, but the comparator answers it with the started key`
        );
      }
    }

    assert.deepEqual(
      sessionSortOrder(sortedBy(UNSUPPORTED_COLUMN))?.keyFor(row),
      startedKey
    );
  });
});

function sortedBy(column: string) {
  return sanitizeQuery({ sortBy: column }, SESSIONS_SURFACE_DATE_WINDOW_FIELD);
}

function ids(items: readonly { id: string }[]): string[] {
  return items.map((item) => item.id);
}

function tiedHarnessSource(): AgentSessionSyncSource {
  return createFakeSource({
    cursorRows: INCOMING_ORDER.map((id) => cursor(id)),
    sessions: {
      "row-zulu": session({
        id: "row-zulu",
        harness: TIED_HARNESS,
        repositoryFullName: REPO_ZULU,
      }),
      "row-alpha": session({
        id: "row-alpha",
        harness: TIED_HARNESS,
        repositoryFullName: REPO_ALPHA,
      }),
      "row-marisol": session({
        id: "row-marisol",
        harness: TIED_HARNESS,
        repositoryFullName: REPO_MARISOL,
      }),
    },
  });
}
