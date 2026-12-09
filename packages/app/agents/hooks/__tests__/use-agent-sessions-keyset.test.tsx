import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useAgentSessionsKeysetWalk } from "../use-agent-sessions-keyset";

const NEXT_CURSOR = "cursor-2";
const SESSIONS_PAGE_SIZE = DEFAULT_TABLE_PAGE_SIZE;

describe("useAgentSessionsKeysetWalk loading rows (ISS-13034)", () => {
  it("does not report a next-page load while a poll re-reads the loaded pages", async () => {
    const reread = deferred<AgentSessionKeysetListPage>();
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("ses-1", false))
      .mockReturnValueOnce(reread.promise);
    const { result } = renderWalk(listPage);
    await waitFor(() => expect(result.current.hasData).toBe(true));

    act(() => {
      result.current.refetch();
    });
    await waitFor(() => expect(listPage).toHaveBeenCalledTimes(2));

    expect(result.current.isFetching).toBe(false);
    reread.resolve(page("ses-1", false));
  });

  it("reports a next-page load while the next page is in flight", async () => {
    const next = deferred<AgentSessionKeysetListPage>();
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("ses-1", true))
      .mockReturnValueOnce(next.promise);
    const { result } = renderWalk(listPage);
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(listPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: NEXT_CURSOR })
    );
    next.resolve(page("ses-2", false));
  });

  it("reports a failed next page as a walk that stopped short", async () => {
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("ses-1", true))
      .mockRejectedValue(new Error("next page failed"));
    const { result } = renderWalk(listPage);
    await waitFor(() => expect(result.current.hasMore).toBe(true));

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.isContinuationError).toBe(true));
    expect(result.current.rows.map((row) => row.id)).toEqual(["ses-1"]);
  });

  it("does not report a failed re-read of a walk with nothing left to load", async () => {
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("ses-1", false))
      .mockRejectedValue(new Error("re-read failed"));
    const { result } = renderWalk(listPage);
    await waitFor(() => expect(result.current.hasData).toBe(true));

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isContinuationError).toBe(false);
  });
});

describe("useAgentSessionsKeysetWalk continuation size (ISS-14526)", () => {
  it("reads a continuation at the batch the scroll rate asks for, floored at the page size", async () => {
    const listPage = vi
      .fn()
      .mockResolvedValueOnce(page("ses-1", true))
      .mockResolvedValueOnce({ ...page("ses-2", true), nextCursor: "cursor-3" })
      .mockResolvedValueOnce(page("ses-3", false));
    const { result } = renderWalk(listPage, SESSIONS_PAGE_SIZE);
    await waitFor(() => expect(result.current.hasMore).toBe(true));
    expect(listPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: SESSIONS_PAGE_SIZE })
    );

    act(() => result.current.loadMore({ rows: 120 }));
    await waitFor(() => expect(listPage).toHaveBeenCalledTimes(2));
    expect(listPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: NEXT_CURSOR, limit: 120 })
    );

    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.loadMore({ rows: 4 }));
    await waitFor(() => expect(listPage).toHaveBeenCalledTimes(3));
    expect(listPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "cursor-3", limit: SESSIONS_PAGE_SIZE })
    );
  });
});

function renderWalk(listPage: AgentSessionsDataSource["listPage"], limit = 1) {
  const source: AgentSessionsDataSource = {
    scope: "keyset-walk-test",
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    listPage,
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage: vi.fn().mockRejectedValue(new Error("usage unused")),
    pageData: vi.fn().mockRejectedValue(new Error("pageData unused")),
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
  };
  return renderHook(
    () => useAgentSessionsKeysetWalk({}, { enabled: true, limit }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders>
          <AgentSessionsDataSourceProvider dataSource={source}>
            {children}
          </AgentSessionsDataSourceProvider>
        </AppCoreStoryProviders>
      ),
    }
  );
}

function page(id: string, hasMore: boolean): AgentSessionKeysetListPage {
  return {
    items: [
      {
        ...createAgentSessionListItemFixture({ id }),
        status: SESSION_STATUS.INACTIVE,
      },
    ],
    hasMore,
    ...(hasMore ? { nextCursor: NEXT_CURSOR } : {}),
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: 1,
      now: "2026-11-06T00:00:00.000Z",
    },
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
