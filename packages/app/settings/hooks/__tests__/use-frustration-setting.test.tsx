import type { SessionFrustrationSettingResponse } from "@repo/api/src/types/settings";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { insightsKeys } from "../../../insights/hooks/use-insights";
import { queryCacheScopeOf } from "../../../shared/query/query-cache-scope";
import {
  makeQueryClient,
  setQueryCacheScope,
} from "../../../shared/query/query-client";
import {
  frustrationSettingKeys,
  useSetFrustrationSetting,
} from "../use-frustration-setting";

const mockApiClient = {
  get: vi.fn(),
  put: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

function createWrapperWithClient(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const ORG_A = queryCacheScopeOf("user-1", "org-a");
const ORG_B = queryCacheScopeOf("user-1", "org-b");

describe("useSetFrustrationSetting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes the setting cache AND invalidates insights so the frustration chart re-derives against the new gate (T0/T21)", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const setQueryDataSpy = vi.spyOn(queryClient, "setQueryData");
    mockApiClient.put.mockResolvedValue({ calculateSessionFrustration: true });

    const { result } = renderHook(() => useSetFrustrationSetting(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    act(() => {
      result.current.mutate(true);
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockApiClient.put).toHaveBeenCalledWith("/settings/frustration", {
      calculateSessionFrustration: true,
    });
    expect(setQueryDataSpy).toHaveBeenCalledWith(frustrationSettingKeys.all, {
      calculateSessionFrustration: true,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: insightsKeys.all,
    });
  });

  it("drops the cache write when the tenant changed while the mutation was in flight (ISS-7442)", async () => {
    const queryClient = makeQueryClient();
    setQueryCacheScope(queryClient, ORG_A);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const put = deferred<SessionFrustrationSettingResponse>();
    mockApiClient.put.mockReturnValue(put.promise);

    const { result } = renderHook(() => useSetFrustrationSetting(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    act(() => {
      result.current.mutate(true);
    });
    await waitFor(() => expect(result.current.isPending).toBe(true));

    setQueryCacheScope(queryClient, ORG_B);
    await act(async () => {
      put.resolve({ calculateSessionFrustration: true });
      await put.promise;
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(
      queryClient.getQueryData(frustrationSettingKeys.all)
    ).toBeUndefined();
    expect(invalidateSpy).not.toHaveBeenCalled();

    setQueryCacheScope(queryClient, ORG_A);
    expect(
      queryClient.getQueryData(frustrationSettingKeys.all)
    ).toBeUndefined();
  });

  it("writes through the same in-flight window when the tenant is unchanged (ISS-7442)", async () => {
    const queryClient = makeQueryClient();
    setQueryCacheScope(queryClient, ORG_A);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const put = deferred<SessionFrustrationSettingResponse>();
    mockApiClient.put.mockReturnValue(put.promise);

    const { result } = renderHook(() => useSetFrustrationSetting(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    act(() => {
      result.current.mutate(true);
    });
    await waitFor(() => expect(result.current.isPending).toBe(true));

    await act(async () => {
      put.resolve({ calculateSessionFrustration: true });
      await put.promise;
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(queryClient.getQueryData(frustrationSettingKeys.all)).toEqual({
      calculateSessionFrustration: true,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: insightsKeys.all });
  });

  it("surfaces mutation failure via isError so the card can render an inline error (T4)", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.put.mockRejectedValue(new Error("network"));

    const { result } = renderHook(() => useSetFrustrationSetting(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    act(() => {
      result.current.mutate(true);
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}
