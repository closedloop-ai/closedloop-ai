import {
  ListPageMode,
  ListPageRefusal,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { expect, it, vi } from "vitest";
import { runListGroups, runListPage } from "@/lib/list-compiler/run-list-page";
import type { AgentSessionKeysetQuery } from "../session-list-keyset-validators";
import {
  readSessionListKeyset,
  readSessionListKeysetGroups,
} from "./session-list-compiled-read";

vi.mock("@/lib/list-compiler/run-list-page", () => ({
  runListPage: vi.fn(),
  runListGroups: vi.fn(),
}));

it("passes the aggregate snapshot budget only on ungrouped Sessions page reads", async () => {
  const organizationId = "0190a000-0000-7000-8000-000000000001";
  const ownerId = "0190a000-0000-7000-8000-000000000002";
  const firstPage: AgentSessionKeysetQuery = {
    pageMode: ListPageMode.Keyset,
    limit: 25,
    listQuery: {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: SessionListField.LastActivity,
          operator: ListFilterOperator.IsBetween,
          min: "2026-08-21T00:00:00.000Z",
          max: "2026-11-18T23:59:59.999Z",
        },
        {
          field: SessionListField.User,
          operator: ListFilterOperator.IsAnyOf,
          values: [ownerId],
        },
      ],
    },
  };
  const refused = {
    ok: false,
    refused: { code: ListPageRefusal.CursorMalformed, details: {} },
  } as const;
  vi.mocked(runListPage).mockResolvedValue(refused);
  vi.mocked(runListGroups).mockResolvedValue(refused);

  const scope = { organizationId };
  const group = { groupBy: SessionListField.User, groupKey: ownerId };
  await readSessionListKeyset(firstPage, scope);
  await readSessionListKeyset({ ...firstPage, cursor: "next" }, scope);
  await readSessionListKeyset({ ...firstPage, ...group }, scope);
  await readSessionListKeyset(
    { ...firstPage, ...group, includeAggregates: false },
    scope
  );
  await readSessionListKeysetGroups(
    { ...firstPage, view: ListPageView.Groups, groupBy: SessionListField.User },
    scope
  );

  expect(runListPage).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      aggregateTimeoutMs: 55_000,
      request: expect.objectContaining({
        expression: expect.objectContaining({
          filters: firstPage.listQuery?.filters,
        }),
      }),
    })
  );
  expect(vi.mocked(runListPage).mock.calls.slice(1)).toEqual([
    [expect.objectContaining({ cursor: "next", aggregateTimeoutMs: 55_000 })],
    [expect.objectContaining({ aggregateTimeoutMs: undefined })],
    [
      expect.objectContaining({
        includeAggregates: false,
        aggregateTimeoutMs: undefined,
      }),
    ],
  ]);
  expect(runListGroups).toHaveBeenCalledTimes(1);
  expect(vi.mocked(runListGroups).mock.calls[0]?.[0]).not.toHaveProperty(
    "aggregateTimeoutMs"
  );
});
