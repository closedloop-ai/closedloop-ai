import {
  type BranchListResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { makeBranchAnalytics } from "../../components/branch-analytics-fixtures";
import { useBranchesPageData } from "../../hooks/use-branches";
import type { BranchesDataSource } from "../branches-data-source";
import { BranchesDataSourceProvider } from "../provider";
import { makeBranchRow } from "./branch-row-test-fixture";

const MISSING_ADAPTER_RE = /AdapterProvider/;
const ANALYTICS_FIXTURE = makeBranchAnalytics();

function fakeSource(scope: string, total: number): BranchesDataSource {
  return {
    scope,
    list: () => Promise.resolve({ items: [], total, viewerScope: "self" }),
    detail: () => Promise.reject(new Error("detail unused")),
    comments: () => Promise.reject(new Error("comments unused")),
    trace: () => Promise.reject(new Error("trace unused")),
    usage: () => Promise.reject(new Error("usage unused")),
    analytics: () => Promise.resolve(ANALYTICS_FIXTURE),
  };
}

function ListTotalProbe({ testId }: { testId: string }) {
  const { data } = useBranchesPageData({});
  return (
    <span data-testid={testId}>
      {data ? `total:${data.list.total}` : "loading"}
    </span>
  );
}

describe("branches data source provider", () => {
  it("scopes the cache by source so two sources under one QueryClient never cross-contaminate", async () => {
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/branches",
            respond: () => completePage(0, 99),
          },
        ]}
      >
        <BranchesDataSourceProvider dataSource={fakeSource("local", 7)}>
          <ListTotalProbe testId="local" />
        </BranchesDataSourceProvider>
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
          <BranchesDataSourceProvider dataSource={fakeSource("local", 7)}>
            <ListTotalProbe testId="local" />
          </BranchesDataSourceProvider>
        </QueryClientProvider>
      )
    ).toThrow(MISSING_ADAPTER_RE);

    errorSpy.mockRestore();
  });
});

function completePage(offset: number, total: number): BranchListResponse {
  const itemCount = Math.min(100, Math.max(0, total - offset));
  return {
    hasMore: offset + itemCount < total,
    items: Array.from({ length: itemCount }, (_, index) =>
      makeBranchRow(`branch-${offset + index}`)
    ),
    total,
    viewerScope: BranchViewerScope.Organization,
  };
}
