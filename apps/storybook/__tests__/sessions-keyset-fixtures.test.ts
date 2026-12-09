import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { Priority } from "@repo/api/src/types/common";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  keysetReadFiltersOn,
  sessionsListFixtureBody,
} from "../stories/surfaces-v2/fixtures/sessions-keyset-fixtures";
import { sessionsListRowsFixture } from "../stories/surfaces-v2/fixtures/sessions-list-fixtures";

const base = sessionsListRowsFixture[0];
if (!base) {
  throw new Error("The Sessions fixture needs a first row");
}
const assignee = base.user;
if (!assignee) {
  throw new Error("The Sessions fixture row needs a user");
}

const rowA: AgentSessionListItem = {
  ...base,
  id: "row-a",
  assignee,
  harness: " Claude-Code ",
  model: " sonnet ",
  priority: Priority.High,
  status: SESSION_STATUS.ACTIVE,
};
const rowB: AgentSessionListItem = {
  ...base,
  id: "row-b",
  assignee: null,
  harness: "   ",
  model: null,
  priority: null,
  status: SESSION_STATUS.INACTIVE,
};
const rowC: AgentSessionListItem = { ...rowA, id: "row-c", model: "  " };
const envelope = { items: [rowA, rowB, rowC], total: 3 };

function keyset(params: Record<string, string>): URLSearchParams {
  return new URLSearchParams({ pageMode: ListPageMode.Keyset, ...params });
}

describe("sessionsListFixtureBody", () => {
  it("falls back to a page size of 1 when limit is absent or not a number", () => {
    const cases: Record<string, string>[] = [{}, { limit: "abc" }];
    for (const params of cases) {
      const body = sessionsListFixtureBody(keyset(params), envelope);
      expect(body).toMatchObject({
        pageInfo: { capability: LIST_PAGE_CAPABILITY, limit: 1 },
      });
    }
  });

  it("counts every row in one null group when groupBy is not a groupable field", () => {
    const body = sessionsListFixtureBody(
      keyset({ limit: "5", view: ListPageView.Groups, groupBy: "nope" }),
      envelope
    );
    expect(body).toMatchObject({
      groups: [{ key: null, count: 3 }],
      total: 3,
    });
    expect(body).not.toHaveProperty("groups.0.subgroups");
  });

  it("splits user groups into harness subgroups, reading a blank harness as null", () => {
    const body = sessionsListFixtureBody(
      keyset({
        limit: "5",
        view: ListPageView.Groups,
        groupBy: SessionListField.User,
        secondaryGroupBy: SessionListField.Harness,
      }),
      envelope
    );
    expect(body).toMatchObject({
      groups: [
        {
          key: assignee.id,
          count: 2,
          subgroups: [{ key: "claude-code", count: 2 }],
        },
        { key: null, count: 1, subgroups: [{ key: null, count: 1 }] },
      ],
    });
  });

  it("groups by model then priority, reading blank or null values as null", () => {
    const body = sessionsListFixtureBody(
      keyset({
        limit: "5",
        view: ListPageView.Groups,
        groupBy: SessionListField.Model,
        secondaryGroupBy: SessionListField.Priority,
      }),
      envelope
    );
    expect(body).toMatchObject({
      groups: [
        { key: "sonnet", count: 1, subgroups: [{ key: Priority.High }] },
        {
          key: null,
          count: 2,
          subgroups: [
            { key: null, count: 1 },
            { key: Priority.High, count: 1 },
          ],
        },
      ],
    });
  });

  it("maps the empty group key to rows whose group value is null", () => {
    const body = sessionsListFixtureBody(
      keyset({
        limit: "5",
        groupBy: SessionListField.Model,
        groupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      }),
      envelope
    );
    expect(body).toMatchObject({ items: [rowB, rowC], hasMore: false });
    expect(body).not.toHaveProperty("total");
  });
});

describe("keysetReadFiltersOn", () => {
  it("answers false when the listQuery carries no filters array", () => {
    const params = new URLSearchParams({
      [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify({}),
    });
    expect(keysetReadFiltersOn(params, SessionListField.Status)).toBe(false);
  });
});
