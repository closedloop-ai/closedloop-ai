import {
  type AgentSessionListItem,
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { ApiError } from "@repo/app/shared/api/api-error";
import { describe, expect, it, vi } from "vitest";
import {
  emptySharedAgentSessionsListGroupsResult,
  emptySharedAgentSessionsListPageResult,
  type SharedAgentSessionsListGroupsResult,
  type SharedAgentSessionsListPageResult,
} from "../../../shared/shared-agent-sessions-contract";
import type { DesktopApi } from "../../types/desktop-api";
import { createLocalAgentSessionsDataSource } from "../local-agent-sessions-data-source";

const LIMIT = 2;

function rows(count: number): AgentSessionListItem[] {
  return Array.from({ length: count }, (_, index) =>
    createAgentSessionListItemFixture({ id: `session-${index}` })
  );
}

function listOver(population: AgentSessionListItem[]) {
  return vi.fn(
    (request?: {
      limit?: number;
      offset?: number;
    }): Promise<AgentSessionListResponse> => {
      const offset = request?.offset ?? 0;
      const limit = request?.limit ?? population.length;
      return Promise.resolve({
        items: population.slice(offset, offset + limit),
        total: population.length,
        viewerScope: AgentSessionViewerScope.Self,
      });
    }
  );
}

function localSource(agentSessionsApi: Record<string, unknown>) {
  const source = createLocalAgentSessionsDataSource({
    agentSessionsApi,
  } as unknown as Pick<DesktopApi, "agentSessionsApi">);
  const listPage = source.listPage;
  if (!listPage) {
    throw new Error("the local source serves no keyset page");
  }
  return listPage;
}

describe("local Sessions keyset walk", () => {
  it("reads main's listPage channel with the page size and cursor", async () => {
    const list = listOver(rows(3));
    const listPageIpc = vi.fn(
      (): Promise<SharedAgentSessionsListPageResult> =>
        Promise.resolve({
          page: {
            items: rows(1),
            hasMore: false,
            pageInfo: {
              capability: LIST_PAGE_CAPABILITY,
              limit: LIMIT,
              now: "2026-11-09T00:00:00.000Z",
            },
          },
        })
    );

    const page = await localSource({ list, listPage: listPageIpc })({
      filters: { statuses: ["active"] },
      limit: LIMIT,
      cursor: "next",
    });

    expect(listPageIpc).toHaveBeenCalledWith(
      expect.objectContaining({ limit: LIMIT, cursor: "next" })
    );
    expect(list).not.toHaveBeenCalled();
    expect(page.items.map((item) => item.id)).toEqual(["session-0"]);
  });

  it("answers main's refusal as the HTTP route's ApiError", async () => {
    const listPage = localSource({
      list: listOver(rows(3)),
      listPage: vi.fn(() =>
        Promise.resolve({ refused: ListQueryRefusal.TooManySortRules })
      ),
    });

    const error = await listPage({
      filters: { sorts: ["repo:asc", "cost:desc"] },
      limit: LIMIT,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: ListQueryRefusal.TooManySortRules,
    });
  });

  it("forwards a group's page to main with its group", async () => {
    const listPageIpc = vi.fn(
      (): Promise<SharedAgentSessionsListPageResult> =>
        Promise.resolve(emptySharedAgentSessionsListPageResult())
    );
    const group = {
      groupBy: SessionListField.Status,
      groupKey: SESSION_STATUS.ACTIVE,
    };

    await localSource({ list: listOver(rows(3)), listPage: listPageIpc })({
      filters: {},
      limit: LIMIT,
      group,
    });

    expect(listPageIpc).toHaveBeenCalledWith(
      expect.objectContaining({ limit: LIMIT, group })
    );
  });

  it("reads a grouped list's headers over main's listGroups channel", async () => {
    const headers = emptySharedAgentSessionsListGroupsResult();
    const listGroupsIpc = vi.fn(
      (): Promise<SharedAgentSessionsListGroupsResult> =>
        Promise.resolve(headers)
    );
    const source = createLocalAgentSessionsDataSource({
      agentSessionsApi: { list: listOver(rows(3)), listGroups: listGroupsIpc },
    } as unknown as Pick<DesktopApi, "agentSessionsApi">);

    const groups = await source.listGroups?.({
      filters: {},
      limit: LIMIT,
      groupBy: SessionListField.Status,
      secondaryGroupBy: SessionListField.User,
    });

    expect(listGroupsIpc).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: LIMIT,
        groupBy: SessionListField.Status,
        secondaryGroupBy: SessionListField.User,
      })
    );
    expect(groups).toEqual("groups" in headers ? headers.groups : undefined);
  });

  it("answers main's grouped refusal as the HTTP route's ApiError", async () => {
    const source = createLocalAgentSessionsDataSource({
      agentSessionsApi: {
        list: listOver(rows(3)),
        listGroups: vi.fn(() =>
          Promise.resolve({ refused: ListQueryRefusal.UnsupportedField })
        ),
      },
    } as unknown as Pick<DesktopApi, "agentSessionsApi">);

    const error = await source
      .listGroups?.({
        filters: {},
        limit: LIMIT,
        groupBy: SessionListField.Repo,
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      status: 400,
      code: ListQueryRefusal.UnsupportedField,
    });
  });
});
