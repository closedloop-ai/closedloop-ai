import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { NavigationCountStatus } from "@repo/api/src/types/navigation-view-model";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsNavBadge } from "../../components/agents-nav-badge";
import { agentsLastVisitedKey } from "../../lib/agents-activity-storage-key";
import { useAgentsNavActivity } from "../use-agents-nav-activity";

describe("useAgentsNavActivity — a failed read is not a count", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(LAST_VISITED_KEY, JSON.stringify(LAST_VISITED_AT));
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("announces a single finished session in the singular", async () => {
    const source = createRespondingSource(1);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    const badge = await screen.findByRole("status");
    expect(badge).toHaveAccessibleName("1 recently finished session");
  });

  it("renders no count at all when the read is rejected", async () => {
    const source = createRejectingSource();

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(FINISHED_SESSIONS_TEXT)).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(FINISHED_SESSIONS_TEXT)
    ).not.toBeInTheDocument();
  });

  it("skips the poll entirely while Agents is the active route (FEA-4142)", async () => {
    const source = createRespondingSource(3);

    render(<AgentsNavBadge isActive />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => {
      expect(localStorage.getItem(LAST_VISITED_KEY)).not.toBe(
        JSON.stringify(LAST_VISITED_AT)
      );
    });
    expect(source.list).not.toHaveBeenCalled();
  });
});

describe("useAgentsNavActivity — an unusable marker is an absent marker", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("CONTROL: a valid ISO marker fetches and shows the badge", async () => {
    localStorage.setItem(LAST_VISITED_KEY, JSON.stringify(LAST_VISITED_AT));
    const source = createRespondingSource(2);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(vi.mocked(source.list).mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ completedAfter: LAST_VISITED_AT })
    );
  });

  it("RED: a bare epoch NUMBER never reaches the query", async () => {
    localStorage.setItem(LAST_VISITED_KEY, "1756598400000");
    const source = createRespondingSource(7);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("RED: a STRING that parses to no instant never reaches the query", async () => {
    localStorage.setItem(LAST_VISITED_KEY, JSON.stringify("banana"));
    const source = createRespondingSource(7);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("RED: a DATE-ONLY string never reaches the query", async () => {
    localStorage.setItem(LAST_VISITED_KEY, JSON.stringify("2026-01-01"));
    const source = createRespondingSource(7);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("PIN(cf): unparseable BYTES were already absent, via a different path", async () => {
    localStorage.setItem(LAST_VISITED_KEY, "banana");
    const source = createRespondingSource(7);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("PIN: an absent marker still disables the query", async () => {
    const source = createRespondingSource(7);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("useAgentsNavActivity — the count says which read it came from", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(LAST_VISITED_KEY, JSON.stringify(LAST_VISITED_AT));
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("reports no count before the first visit is recorded", async () => {
    localStorage.clear();
    const source = createRespondingSource(3);

    const { result } = renderHook(
      () => useAgentsNavActivity({ isActive: false }),
      { wrapper: createDataSourceWrapper(source) }
    );

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(result.current.count).toBeUndefined();
  });

  it("reports no count while Agents is the open route", () => {
    const source = createRespondingSource(3);

    const { result } = renderHook(
      () => useAgentsNavActivity({ isActive: true }),
      { wrapper: createDataSourceWrapper(source) }
    );

    expect(result.current.count).toBeUndefined();
  });

  it("fires no count query for a row the host is not offering", async () => {
    const source = createRespondingSource(3);

    const { rerender, result } = renderHook(
      ({ offered }: { offered: boolean }) =>
        useAgentsNavActivity({ isActive: false, offered }),
      {
        initialProps: { offered: false },
        wrapper: createDataSourceWrapper(source),
      }
    );

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(result.current.count).toBeUndefined();

    rerender({ offered: true });
    await waitFor(() => expect(source.list).toHaveBeenCalled());
  });

  it("reports a pending count while the read is in flight", () => {
    const source = createPendingSource();

    const { result } = renderHook(
      () => useAgentsNavActivity({ isActive: false }),
      { wrapper: createDataSourceWrapper(source) }
    );

    expect(result.current.count).toEqual({
      status: NavigationCountStatus.Pending,
    });
  });

  it("reports an unavailable count, not a zero, when the read fails", async () => {
    const source = createRejectingSource();

    const { result } = renderHook(
      () => useAgentsNavActivity({ isActive: false }),
      { wrapper: createDataSourceWrapper(source) }
    );

    await waitFor(() =>
      expect(result.current.count).toEqual({
        status: NavigationCountStatus.Unavailable,
      })
    );
  });

  it("stamps the visit once when Agents becomes the open route", async () => {
    const source = createRespondingSource(3);
    const stamps: string[] = [];
    const recordStamp = (event: Event) => {
      if (event instanceof StorageEvent && event.key === LAST_VISITED_KEY) {
        stamps.push(String(event.newValue));
      }
    };
    globalThis.addEventListener("storage", recordStamp);

    try {
      const { rerender } = renderHook(
        ({ isActive }: { isActive: boolean }) =>
          useAgentsNavActivity({ isActive }),
        {
          initialProps: { isActive: false },
          wrapper: createDataSourceWrapper(source),
        }
      );
      expect(stamps).toHaveLength(0);

      rerender({ isActive: true });
      rerender({ isActive: true });

      await waitFor(() => expect(stamps).toHaveLength(1));
    } finally {
      globalThis.removeEventListener("storage", recordStamp);
    }
  });
});

function createRespondingSource(total: number): AgentSessionsDataSource {
  return {
    ...baseSource(),
    list: vi.fn().mockResolvedValue({
      items: [],
      total,
      viewerScope: AgentSessionViewerScope.Organization,
    } satisfies AgentSessionListResponse),
  };
}

function createRejectingSource(): AgentSessionsDataSource {
  return {
    ...baseSource(),
    list: vi.fn().mockRejectedValue(new Error("401 Unauthorized")),
  };
}

function createPendingSource(): AgentSessionsDataSource {
  return {
    ...baseSource(),
    list: vi.fn().mockReturnValue(new Promise(() => undefined)),
  };
}

function baseSource(): AgentSessionsDataSource {
  return {
    scope: "source",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn().mockRejectedValue(new Error("list unused")),
    detail: vi.fn().mockRejectedValue(new Error("detail unused")),
    usage: vi.fn().mockRejectedValue(new Error("usage unused")),
    analytics: vi.fn().mockRejectedValue(new Error("analytics unused")),
    pageData: vi.fn().mockRejectedValue(new Error("pageData unused")),
  };
}

function createDataSourceWrapper(source: AgentSessionsDataSource) {
  return ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders>
      <AgentSessionsDataSourceProvider dataSource={source}>
        {children}
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

const ORG_ID = "org_test";
const LAST_VISITED_KEY = agentsLastVisitedKey(ORG_ID);
const LAST_VISITED_AT = "2026-07-01T00:00:00.000Z";
const FINISHED_SESSIONS_TEXT = /recently finished/i;
