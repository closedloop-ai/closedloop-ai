import {
  GitHubBackfillRetryErrorCode,
  GitHubBackfillStatus,
} from "@repo/api/src/types/github";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { branchesKeys } from "../../../branches/hooks/use-branches";
import { ApiError } from "../../../shared/api/api-error";
import { usePostConnectBackfill } from "../use-post-connect-backfill";

const mockApiClient = {
  get: vi.fn(),
  post: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const POLL_INTERVAL_MS = 5000;
const claimStart = () => true;
const POLL_CEILING_MS = 6 * 60 * 1000;

describe("usePostConnectBackfill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiClient.post.mockResolvedValue({
      accepted: true,
      status: GitHubBackfillStatus.Running,
    });
    mockApiClient.get.mockResolvedValue({
      summary: { status: GitHubBackfillStatus.Completed },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not start a run until connect has reported success", () => {
    renderHook(() => usePostConnectBackfill({ claimStart, enabled: false }), {
      wrapper: createWrapperWithClient(createTestQueryClient()),
    });

    expect(mockApiClient.post).not.toHaveBeenCalled();
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("starts the apply run once and does not pin a long client deadline to it", async () => {
    const { rerender } = renderHook(
      () => usePostConnectBackfill({ claimStart, enabled: true }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );

    await waitFor(() => expect(mockApiClient.post).toHaveBeenCalledTimes(1));
    rerender();
    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalled());

    expect(mockApiClient.post).toHaveBeenCalledTimes(1);
    expect(mockApiClient.post).toHaveBeenCalledWith(
      "/integrations/github/backfill",
      { mode: "apply" }
    );
  });

  it("refreshes branches while the run is still sweeping, then stops polling", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApiClient.get.mockResolvedValue({
      summary: { status: GitHubBackfillStatus.Running },
    });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    renderHook(() => usePostConnectBackfill({ claimStart, enabled: true }), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: branchesKeys.all,
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(mockApiClient.get.mock.calls.length).toBeGreaterThan(1);

    mockApiClient.get.mockResolvedValue({
      summary: { status: GitHubBackfillStatus.Completed },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    const settledCallCount = mockApiClient.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4);
    });

    expect(mockApiClient.get.mock.calls.length).toBe(settledCallCount);
  });

  it("reports a refused start and never polls a run that did not begin", async () => {
    mockApiClient.post.mockRejectedValue(new ApiError("boom", 500));
    const onError = vi.fn();

    renderHook(
      () => usePostConnectBackfill({ claimStart, enabled: true, onError }),
      {
        wrapper: createWrapperWithClient(createTestQueryClient()),
      }
    );

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("invalidates branches on the settle path even when the start fails", async () => {
    mockApiClient.post.mockRejectedValue(new ApiError("boom", 500));
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    renderHook(() => usePostConnectBackfill({ claimStart, enabled: true }), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() =>
      expect(
        invalidateSpy.mock.calls.filter(
          ([arg]) => arg?.queryKey?.[0] === branchesKeys.all[0]
        )
      ).toHaveLength(2)
    );
  });

  it("follows the run already in flight when the start is refused as deferred", async () => {
    mockApiClient.post.mockRejectedValue(
      new ApiError("already running", 429, {
        code: GitHubBackfillRetryErrorCode.Deferred,
      })
    );
    const onError = vi.fn();

    renderHook(
      () => usePostConnectBackfill({ claimStart, enabled: true, onError }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalled());
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a 429 that is not the deferred code and never polls", async () => {
    mockApiClient.post.mockRejectedValue(new ApiError("slow down", 429));
    const onError = vi.fn();

    renderHook(
      () => usePostConnectBackfill({ claimStart, enabled: true, onError }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("stops polling when the status read starts failing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApiClient.get.mockResolvedValueOnce({
      summary: { status: GitHubBackfillStatus.Running },
    });
    mockApiClient.get.mockRejectedValue(new ApiError("boom", 500));

    renderHook(() => usePostConnectBackfill({ claimStart, enabled: true }), {
      wrapper: createWrapperWithClient(createTestQueryClient()),
    });

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4);
    });
    const settledCallCount = mockApiClient.get.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 20);
    });

    expect(mockApiClient.get.mock.calls.length).toBe(settledCallCount);
  });

  it("follows a sibling mount's run instead of firing a second one", async () => {
    const claimLost = () => false;

    renderHook(
      () => usePostConnectBackfill({ claimStart: claimLost, enabled: true }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalled());
    expect(mockApiClient.post).not.toHaveBeenCalled();
  });

  it("stops polling at the ceiling even while the server still says running", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApiClient.get.mockResolvedValue({
      summary: { status: GitHubBackfillStatus.Running },
    });

    renderHook(() => usePostConnectBackfill({ claimStart, enabled: true }), {
      wrapper: createWrapperWithClient(createTestQueryClient()),
    });

    await waitFor(() => expect(mockApiClient.get).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_CEILING_MS + POLL_INTERVAL_MS * 2);
    });
    const ceilingCallCount = mockApiClient.get.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);
    });

    expect(mockApiClient.get.mock.calls.length).toBe(ceilingCallCount);
    expect(ceilingCallCount).toBeLessThan(
      POLL_CEILING_MS / POLL_INTERVAL_MS + 5
    );
  });
});
