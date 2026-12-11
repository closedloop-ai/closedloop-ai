import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { useAgentSessions } from "../../hooks/use-agent-sessions";
import type { AgentSessionsDataSource } from "../agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "../provider";

const MISSING_ADAPTER_RE = /AdapterProvider/;

function fakeSource(scope: string, total: number): AgentSessionsDataSource {
  return {
    scope,
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => Promise.resolve({ items: [], total, viewerScope: "self" }),
    detail: () => Promise.reject(new Error("detail unused")),
    usage: () => Promise.reject(new Error("usage unused")),
    analytics: () => Promise.reject(new Error("analytics unused")),
    pageData: () => Promise.reject(new Error("pageData unused")),
  };
}

function ListTotalProbe({ testId }: { testId: string }) {
  const { data } = useAgentSessions({});
  return (
    <span data-testid={testId}>{data ? `total:${data.total}` : "loading"}</span>
  );
}

describe("agent sessions data source provider", () => {
  it("scopes the cache by source so two sources under one QueryClient never cross-contaminate (FEA-1834)", async () => {
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/agent-sessions",
            respond: () => ({ items: [], total: 99, viewerScope: "self" }),
          },
        ]}
      >
        <AgentSessionsDataSourceProvider dataSource={fakeSource("local", 7)}>
          <ListTotalProbe testId="local" />
        </AgentSessionsDataSourceProvider>
        <ListTotalProbe testId="http" />
      </AppCoreStoryProviders>
    );

    await waitFor(() => {
      expect(screen.getByTestId("local")).toHaveTextContent("total:7");
      expect(screen.getByTestId("http")).toHaveTextContent("total:99");
    });
  });

  it("requires the API/auth stack even when a non-HTTP source is injected (documented contract)", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    expect(() =>
      render(
        <QueryClientProvider client={queryClient}>
          <AgentSessionsDataSourceProvider dataSource={fakeSource("local", 7)}>
            <ListTotalProbe testId="local" />
          </AgentSessionsDataSourceProvider>
        </QueryClientProvider>
      )
    ).toThrow(MISSING_ADAPTER_RE);

    errorSpy.mockRestore();
  });
});
