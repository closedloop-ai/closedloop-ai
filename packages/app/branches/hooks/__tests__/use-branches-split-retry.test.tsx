import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import {
  MAX_TRANSIENT_QUERY_RETRIES,
  makeQueryClient,
} from "../../../shared/query/query-client";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { BranchesDataSource } from "../../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { useBranchesPageData } from "../use-branches";

const EMPTY_ANALYTICS = {
  kpis: {},
  series: [],
} as unknown as BranchAnalytics;

function rejectingSplitSource(rejection: unknown) {
  const listSpy = vi.fn(() => Promise.reject(rejection));
  const source = {
    scope: "http",
    list: listSpy,
    analytics: vi.fn(() => Promise.resolve(EMPTY_ANALYTICS)),
  } as unknown as BranchesDataSource;
  return { source, listSpy };
}

function ErrorProbe() {
  const { isError } = useBranchesPageData({ owner: "alice", limit: 25 });
  return <span data-testid="probe">{isError ? "error" : "pending"}</span>;
}

function renderSplitProbe(rejection: unknown) {
  const { source, listSpy } = rejectingSplitSource(rejection);
  render(
    <AppCoreStoryProviders>
      <BranchesDataSourceProvider
        dataSource={source}
        queryClient={makeQueryClient()}
      >
        <ErrorProbe />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return listSpy;
}

describe("ISS-9789 — split-path retry policy", () => {
  it("issues exactly one request for a 403", async () => {
    const listSpy = renderSplitProbe(new ApiError("branches forbidden", 403));

    await waitFor(() =>
      expect(screen.getByTestId("probe")).toHaveTextContent("error")
    );

    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it("still retries a transport failure that carried no response", async () => {
    const listSpy = renderSplitProbe(new Error("network unreachable"));

    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThan(1), {
      timeout: 5000,
    });
    expect(listSpy.mock.calls.length).toBeLessThanOrEqual(
      MAX_TRANSIENT_QUERY_RETRIES + 1
    );
  });
});
