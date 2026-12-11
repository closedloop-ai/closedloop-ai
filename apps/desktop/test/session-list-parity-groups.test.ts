import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression.js";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import {
  bindParityGroupOwners,
  SESSION_LIST_PARITY_GROUP_CASES,
  SESSION_LIST_PARITY_GROUP_ROWS,
} from "@repo/lib/sessions/__tests__/session-list-parity-groups.js";
import { bindParityOwners } from "@repo/lib/sessions/__tests__/session-list-parity-model.js";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readSharedAgentSessionsListGroups,
  readSharedAgentSessionsListPage,
} from "../src/main/dashboard/agent-dashboard-session-list-page.js";
import {
  ensureOrgDirectory,
  resetOrgDirectoryCacheForTest,
} from "../src/main/session/org-directory-cache.js";
import { getSharedAgentSessionsListGroups } from "../src/main/session/shared-agent-sessions-groups.js";
import {
  closeParityHost,
  openParityStore,
  PARITY_API_KEY,
  PARITY_API_ORIGIN,
  PARITY_OWNER_IDS,
  type ParityTestDb,
  parityOrgDirectoryResponse,
} from "./support/session-list-parity-host.js";

const LIMIT = 50;
let store: Promise<ParityTestDb> | undefined;

beforeEach(async () => {
  resetOrgDirectoryCacheForTest();
  await ensureOrgDirectory({
    getApiOrigin: () => PARITY_API_ORIGIN,
    getApiKey: () => PARITY_API_KEY,
    fetchImpl: parityOrgDirectoryResponse,
  });
});

afterEach(() => {
  resetOrgDirectoryCacheForTest();
});

afterAll(async () => {
  store = undefined;
  await closeParityHost();
});

describe("Sessions grouped headers parity, desktop (ISS-14253)", () => {
  it.each(SESSION_LIST_PARITY_GROUP_CASES)(
    "conforms: $name",
    async (groupCase) => {
      store ??= openParityStore(SESSION_LIST_PARITY_GROUP_ROWS);
      const db = await store;
      const filters = {
        [LIST_QUERY_EXPRESSION_PARAM]: bindParityOwners(
          groupCase.expression,
          PARITY_OWNER_IDS
        ),
      };
      const groups = await readGroups(
        db,
        filters,
        groupCase.groupBy,
        groupCase.secondaryGroupBy
      );

      expect({ groups: groups.groups, total: groups.total }).toEqual({
        groups: bindParityGroupOwners(
          groupCase.expectedGroups,
          PARITY_OWNER_IDS
        ),
        total: groupCase.expectedTotal,
      });
      expect(await pageCounts(db, filters, groupCase, groups.groups)).toEqual(
        headerCounts(groups.groups)
      );
    }
  );

  it("counts a predicate the cursor SQL cannot state as its pages serve it", async () => {
    store ??= openParityStore(SESSION_LIST_PARITY_GROUP_ROWS);
    const db = await store;
    const filters = { ids: ["g1", "g3", "g4", "g6"] };
    const groupCase = {
      groupBy: SessionListField.Harness,
      secondaryGroupBy: SessionListField.Model,
    };
    const groups = await readGroups(
      db,
      filters,
      groupCase.groupBy,
      groupCase.secondaryGroupBy
    );

    expect(groups.groups).toEqual([
      { key: "claude", count: 1, subgroups: [{ key: "opus", count: 1 }] },
      {
        key: "codex",
        count: 3,
        subgroups: [
          { key: "opus", count: 1 },
          { key: null, count: 2 },
        ],
      },
    ]);
    expect(await pageCounts(db, filters, groupCase, groups.groups)).toEqual(
      headerCounts(groups.groups)
    );
  });
});

type GroupHeaders = Awaited<
  ReturnType<typeof getSharedAgentSessionsListGroups>
>["groups"];

async function readGroups(
  db: ParityTestDb,
  filters: Record<string, unknown>,
  groupBy: SessionListField,
  secondaryGroupBy: SessionListField | undefined
) {
  const result = await readSharedAgentSessionsListGroups(
    {
      ...filters,
      limit: LIMIT,
      groupBy,
      ...(secondaryGroupBy === undefined ? {} : { secondaryGroupBy }),
    },
    (request, grouping, limit) =>
      getSharedAgentSessionsListGroups(db.syncSource, request, grouping, limit)
  );
  if ("refused" in result) {
    throw new Error(`refused: ${result.refused}`);
  }
  return result.groups;
}

function headerCounts(groups: GroupHeaders): Record<string, PageCount> {
  const both = (count: number) => ({ total: count, rows: count });
  return Object.fromEntries(
    groups.flatMap((header) => [
      [pathOf(header.key), both(header.count)],
      ...(header.subgroups ?? []).map((cell) => [
        pathOf(header.key, cell.key),
        both(cell.count),
      ]),
    ])
  );
}

async function pageCounts(
  db: ParityTestDb,
  filters: Record<string, unknown>,
  grouping: { groupBy: SessionListField; secondaryGroupBy?: SessionListField },
  groups: GroupHeaders
): Promise<Record<string, PageCount>> {
  const { projectSessionList } = db.syncSource;
  if (!projectSessionList) {
    throw new Error("the SQLite source projects no list");
  }
  const counts: Record<string, PageCount> = {};
  const readCell = async (
    group: Record<string, string>,
    path: string
  ): Promise<void> => {
    const result = await readSharedAgentSessionsListPage(
      { ...filters, limit: LIMIT, group },
      async (request) =>
        await projectSessionList({ request, computeTargetId: null, users: [] })
    );
    if ("refused" in result) {
      throw new Error(`refused: ${result.refused}`);
    }
    counts[path] = {
      total: result.page.total,
      rows: result.page.items.length,
    };
  };
  for (const header of groups) {
    const primary = {
      groupBy: grouping.groupBy,
      groupKey: header.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
    };
    await readCell(primary, pathOf(header.key));
    for (const cell of header.subgroups ?? []) {
      await readCell(
        {
          ...primary,
          secondaryGroupBy: grouping.secondaryGroupBy ?? grouping.groupBy,
          secondaryGroupKey: cell.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
        },
        pathOf(header.key, cell.key)
      );
    }
  }
  return counts;
}

type PageCount = { total: number | undefined; rows: number };

function pathOf(key: string | null, subkey?: string | null): string {
  return JSON.stringify(subkey === undefined ? [key] : [key, subkey]);
}
