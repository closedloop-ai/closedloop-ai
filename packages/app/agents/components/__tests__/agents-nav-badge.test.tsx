import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsNavBadge } from "../agents-nav-badge";

const ORG_ID = "org_test";
const LAST_VISITED_KEY = `closedloop.app.agents.lastVisitedAt.${ORG_ID}`;

describe("AgentsNavBadge", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders nothing and never fetches before the first visit is recorded", async () => {
    const source = createSource(5);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    await waitFor(() => expect(source.list).not.toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the finished-since-last-visit count with an accessible name", async () => {
    localStorage.setItem(
      LAST_VISITED_KEY,
      JSON.stringify("2026-07-01T00:00:00.000Z")
    );
    const source = createSource(3);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    const badge = await screen.findByRole("status");
    expect(badge).toHaveTextContent("3");
    expect(badge).toHaveAccessibleName("3 recently finished sessions");

    const listCall = vi.mocked(source.list).mock.calls[0]?.[0];
    expect(listCall).toEqual(
      expect.objectContaining({
        statuses: [SESSION_STATUS.INACTIVE],
        completedAfter: "2026-07-01T00:00:00.000Z",
        countOnly: true,
      })
    );
    expect(listCall?.startDate).toBeUndefined();
  });

  it("renders a capped 9+ display for large counts while announcing the true count", async () => {
    localStorage.setItem(
      LAST_VISITED_KEY,
      JSON.stringify("2026-07-01T00:00:00.000Z")
    );
    const source = createSource(412);

    render(<AgentsNavBadge isActive={false} />, {
      wrapper: createDataSourceWrapper(source),
    });

    const badge = await screen.findByRole("status");
    expect(badge).toHaveTextContent("9+");
    expect(badge).toHaveAccessibleName("412 recently finished sessions");
  });

  it("hides the badge and stamps the visit when Agents is the active route", async () => {
    localStorage.setItem(
      LAST_VISITED_KEY,
      JSON.stringify("2026-07-01T00:00:00.000Z")
    );
    const source = createSource(3);

    render(<AgentsNavBadge isActive />, {
      wrapper: createDataSourceWrapper(source),
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await waitFor(() => {
      const stored = localStorage.getItem(LAST_VISITED_KEY);
      expect(stored).not.toBe(JSON.stringify("2026-07-01T00:00:00.000Z"));
      expect(stored).not.toBeNull();
    });
  });
});

function createSource(total: number): AgentSessionsDataSource {
  return {
    scope: "source",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn().mockResolvedValue({
      items: [],
      total,
      viewerScope: AgentSessionViewerScope.Organization,
    } satisfies AgentSessionListResponse),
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
