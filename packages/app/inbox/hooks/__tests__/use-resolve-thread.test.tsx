// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { useResolveThread } from "../use-resolve-thread";

const source = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("../../../shared/comments/use-artifact-comments", () => ({
  useHttpCommentsDataSource: () => source,
}));

function setup() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useResolveThread(), { wrapper });
}

describe("useResolveThread", () => {
  it("settles a policy refusal (403) as no change instead of an error", async () => {
    source.resolve.mockRejectedValue(new ApiError("denied", 403));
    const { result } = setup();

    result.current.mutate("t1");

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("still fails on any other error, so the shared toast reports it", async () => {
    source.resolve.mockRejectedValue(new ApiError("boom", 500));
    const { result } = setup();

    result.current.mutate("t1");

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
