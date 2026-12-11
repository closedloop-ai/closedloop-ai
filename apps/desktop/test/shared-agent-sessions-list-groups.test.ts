import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  readSharedAgentSessionsListGroups,
  readSharedAgentSessionsListPage,
} from "../src/main/dashboard/agent-dashboard-session-list-page.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import { getSharedAgentSessionsListGroups } from "../src/main/session/shared-agent-sessions-groups.js";
import type { SharedAgentSessionsListRequest } from "../src/shared/shared-agent-sessions-contract.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

const LIMIT = 50;
const USER_A = "user-a";
const USER_B = "user-b";
const LEGACY_STORED_STATUS = "completed";

describe("local Sessions grouped headers", () => {
  it("counts each status and nests each owner under it", async () => {
    const groups = await getSharedAgentSessionsListGroups(
      seededSource(),
      {},
      {
        groupBy: SessionListField.Status,
        secondaryGroupBy: SessionListField.User,
      },
      LIMIT
    );

    expect(groups.groups).toEqual([
      {
        key: SESSION_STATUS.ACTIVE,
        count: 2,
        subgroups: [
          { key: USER_A, count: 1 },
          { key: null, count: 1 },
        ],
      },
      {
        key: SESSION_STATUS.INACTIVE,
        count: 2,
        subgroups: [
          { key: USER_A, count: 1 },
          { key: USER_B, count: 1 },
        ],
      },
    ]);
  });

  it("totals the list's own total under the same filters", async () => {
    const filters = { userIds: [USER_A] };
    const groups = await getSharedAgentSessionsListGroups(
      seededSource(),
      filters,
      { groupBy: SessionListField.Harness },
      LIMIT
    );
    const list = await getSharedAgentSessions(seededSource(), filters);

    expect(groups.total).toBe(2);
    expect(groups.total).toBe(list.total);
    expect(groups.groups).toEqual([{ key: "claude", count: 2 }]);
  });

  it("folds harness case together and a blank harness into the no-value group", async () => {
    const groups = await getSharedAgentSessionsListGroups(
      seededSource(),
      {},
      { groupBy: SessionListField.Harness },
      LIMIT
    );

    expect(groups.groups).toEqual([
      { key: "claude", count: 2 },
      { key: "codex", count: 1 },
      { key: null, count: 1 },
    ]);
  });

  it("serves each group's page with exactly the rows its header counts", async () => {
    const source = seededSource();
    const groups = await getSharedAgentSessionsListGroups(
      source,
      {},
      { groupBy: SessionListField.Harness },
      LIMIT
    );
    const readList = (request: SharedAgentSessionsListRequest) =>
      getSharedAgentSessions(source, request);
    const rowsByKey: Record<string, string[]> = {};
    for (const header of groups.groups) {
      const groupKey = header.key ?? LIST_PAGE_EMPTY_GROUP_KEY;
      const result = await readSharedAgentSessionsListPage(
        {
          limit: LIMIT,
          group: { groupBy: SessionListField.Harness, groupKey },
        },
        readList
      );
      if ("refused" in result) {
        throw new Error(`refused: ${result.refused}`);
      }
      expect(result.page.total).toBe(header.count);
      rowsByKey[groupKey] = result.page.items.map((item) => item.id).sort();
    }

    expect(rowsByKey).toEqual({
      claude: ["s-1", "s-2"],
      codex: ["s-4"],
      [LIST_PAGE_EMPTY_GROUP_KEY]: ["s-3"],
    });
  });

  it("serves a nested cell's page with exactly the rows its cell counts", async () => {
    const source = seededSource();
    const result = await readSharedAgentSessionsListPage(
      {
        limit: LIMIT,
        group: {
          groupBy: SessionListField.Status,
          groupKey: SESSION_STATUS.INACTIVE,
          secondaryGroupBy: SessionListField.User,
          secondaryGroupKey: USER_B,
        },
      },
      (request) => getSharedAgentSessions(source, request)
    );
    if ("refused" in result) {
      throw new Error(`refused: ${result.refused}`);
    }

    expect(result.page.items.map((item) => item.id)).toEqual(["s-3"]);
    expect(result.page.total).toBe(1);
  });

  it("narrows headers and group pages by the window before hydrating", async () => {
    const source = seededSource();
    const startDate = "2026-01-01T00:00:00.000Z";
    await getSharedAgentSessionsListGroups(
      source,
      { startDate },
      { groupBy: SessionListField.Harness },
      LIMIT
    );
    await getSharedAgentSessions(source, {
      startDate,
      group: { groupBy: SessionListField.Harness, groupKey: "claude" },
    });

    const kinds = source.calls.map((call) => call.kind);
    expect(kinds).not.toContain("listAllSessionCursorRows");
    const narrowed = source.calls.filter(
      (call) => call.kind === "listSessionCursorPage"
    );
    expect(narrowed).toHaveLength(2);
    for (const call of narrowed) {
      expect(call.cursorPageRequest?.startDate).toEqual(new Date(startDate));
    }
  });

  it("refuses a grouping field the local read cannot group by", async () => {
    const source = seededSource();
    const page = await readSharedAgentSessionsListPage(
      {
        limit: LIMIT,
        group: { groupBy: SessionListField.Repo, groupKey: "closedloop-ai/x" },
      },
      (request) => getSharedAgentSessions(source, request)
    );
    const headers = await readSharedAgentSessionsListGroups(
      { limit: LIMIT, groupBy: SessionListField.Repo },
      (request, grouping, limit) =>
        getSharedAgentSessionsListGroups(source, request, grouping, limit)
    );

    expect(page).toEqual({ refused: ListQueryRefusal.UnsupportedField });
    expect(headers).toEqual({ refused: ListQueryRefusal.UnsupportedField });
  });
});

function seededSource(): ReturnType<typeof createFakeSource> {
  const ids = ["s-1", "s-2", "s-3", "s-4"];
  return createFakeSource({
    cursorRows: ids.map((id) => cursor(id)),
    sessions: {
      "s-1": session({
        id: "s-1",
        status: SESSION_STATUS.ACTIVE,
        userId: USER_A,
        harness: "Claude",
      }),
      "s-2": session({
        id: "s-2",
        status: SESSION_STATUS.INACTIVE,
        userId: USER_A,
        harness: "claude",
      }),
      "s-3": session({
        id: "s-3",
        status: SESSION_STATUS.INACTIVE,
        userId: USER_B,
        harness: "  ",
      }),
      "s-4": session({
        id: "s-4",
        status: LEGACY_STORED_STATUS,
        harness: "codex",
      }),
    },
  });
}
