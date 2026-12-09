import type { OnboardingStatus } from "@repo/api/src/types/onboarding";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { shouldRetryQuery } from "../../../shared/query/query-client";
import {
  onboardingKeys,
  useDismissChecklist,
  useOnboardingStatus,
} from "../use-onboarding";

const mockApiClient = {
  get: vi.fn(),
  put: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const USER_A = "user-a";
const USER_B = "user-b";
const ORG_A = "org-a";
const ORG_B = "org-b";

function status(checklistDismissed: boolean): OnboardingStatus {
  return { wizardCompleted: true, checklistDismissed, checklist: [] };
}

function createMutationTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      mutations: { retry: false },
    },
  });
}

function createRetryingTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { gcTime: 0, retry: shouldRetryQuery, retryDelay: 0 },
    },
  });
}

function createOnboardingWrapper(
  queryClient: QueryClient,
  userId: string | null,
  isLoaded = true,
  orgId: string | null = ORG_A
) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <AuthAdapterProvider
        adapter={createStaticAuthAdapter({ isLoaded, orgId, userId })}
      >
        {children}
      </AuthAdapterProvider>
    </QueryClientProvider>
  );
}

function createSwitchableWrapper(queryClient: QueryClient) {
  let identity: {
    isLoaded: boolean;
    orgId: string | null;
    userId: string | null;
  } = { isLoaded: false, orgId: null, userId: null };

  const adapter = {
    useAuthSnapshot: () => ({
      ...identity,
      getToken: () => Promise.resolve("test-token"),
    }),
  };

  return {
    setIdentity(next: {
      isLoaded: boolean;
      orgId: string | null;
      userId: string | null;
    }) {
      identity = next;
    },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <AuthAdapterProvider adapter={adapter}>{children}</AuthAdapterProvider>
      </QueryClientProvider>
    ),
  };
}

describe("useOnboardingStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never shows account A's dismissal to account B across one tab's switch", async () => {
    const queryClient = createTestQueryClient();
    const { wrapper, setIdentity } = createSwitchableWrapper(queryClient);
    mockApiClient.get.mockResolvedValue(status(true));

    setIdentity({ isLoaded: true, orgId: ORG_A, userId: USER_A });
    const view = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() =>
      expect(view.result.current.data?.checklistDismissed).toBe(true)
    );

    setIdentity({ isLoaded: false, orgId: null, userId: null });
    view.rerender();
    await waitFor(() => expect(view.result.current.isPending).toBe(true));
    expect(view.result.current.data).toBeUndefined();

    mockApiClient.get.mockResolvedValue(status(false));
    setIdentity({ isLoaded: true, orgId: ORG_A, userId: USER_B });
    view.rerender();

    await waitFor(() =>
      expect(view.result.current.data?.checklistDismissed).toBe(false)
    );
    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
    expect(
      queryClient.getQueryData(onboardingKeys.status(ORG_A, USER_B))
    ).toEqual(status(false));
  });

  it("never shows one org's status after the same user switches orgs", async () => {
    const queryClient = createTestQueryClient();
    const { wrapper, setIdentity } = createSwitchableWrapper(queryClient);
    mockApiClient.get.mockResolvedValue(status(true));

    setIdentity({ isLoaded: true, orgId: ORG_A, userId: USER_A });
    const view = renderHook(() => useOnboardingStatus(), { wrapper });
    await waitFor(() =>
      expect(view.result.current.data?.checklistDismissed).toBe(true)
    );

    mockApiClient.get.mockResolvedValue(status(false));
    setIdentity({ isLoaded: true, orgId: ORG_B, userId: USER_A });
    view.rerender();

    await waitFor(() =>
      expect(view.result.current.data?.checklistDismissed).toBe(false)
    );
    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
    expect(
      queryClient.getQueryData(onboardingKeys.status(ORG_B, USER_A))
    ).toEqual(status(false));
  });

  it("does not fetch or cache anything before the identity hydrates", async () => {
    const queryClient = createTestQueryClient();

    const { result } = renderHook(() => useOnboardingStatus(), {
      wrapper: createOnboardingWrapper(queryClient, null, false),
    });

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(mockApiClient.get).not.toHaveBeenCalled();
    expect(
      queryClient.getQueryData(onboardingKeys.status(null, null))
    ).toBeUndefined();
  });

  it("stays idle for a loaded-but-signed-out shell", async () => {
    const queryClient = createTestQueryClient();

    const { result } = renderHook(() => useOnboardingStatus(), {
      wrapper: createOnboardingWrapper(queryClient, null),
    });

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("lets a caller narrow the gate but never widen it", () => {
    const queryClient = createTestQueryClient();

    renderHook(() => useOnboardingStatus({ enabled: true }), {
      wrapper: createOnboardingWrapper(queryClient, null, false),
    });

    expect(mockApiClient.get).not.toHaveBeenCalled();
  });

  it("turns a malformed 2xx into a query error with no data, on its first read", async () => {
    const queryClient = createRetryingTestQueryClient();
    mockApiClient.get.mockResolvedValue({});

    const { result } = renderHook(() => useOnboardingStatus(), {
      wrapper: createOnboardingWrapper(queryClient, USER_A),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
  });

  it("still retries a read that got no response", async () => {
    const queryClient = createRetryingTestQueryClient();
    mockApiClient.get
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(status(false));

    const { result } = renderHook(() => useOnboardingStatus(), {
      wrapper: createOnboardingWrapper(queryClient, USER_A),
    });

    await waitFor(() => expect(result.current.data).toEqual(status(false)));
    expect(mockApiClient.get).toHaveBeenCalledTimes(2);
  });
});

describe("useDismissChecklist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes the returned status into the caller's cache with no refetch window", async () => {
    const queryClient = createMutationTestQueryClient();
    queryClient.setQueryData(
      onboardingKeys.status(ORG_A, USER_A),
      status(false)
    );
    mockApiClient.put.mockResolvedValue(status(true));

    const { result } = renderHook(() => useDismissChecklist(), {
      wrapper: createOnboardingWrapper(queryClient, USER_A),
    });
    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(mockApiClient.put).toHaveBeenCalledWith(
      "/onboarding/dismiss-checklist",
      {}
    );
    expect(
      queryClient.getQueryData(onboardingKeys.status(ORG_A, USER_A))
    ).toEqual(status(true));
    expect(
      queryClient.getQueryState(onboardingKeys.status(ORG_A, USER_A))
        ?.isInvalidated
    ).toBe(false);
    expect(mockApiClient.get).not.toHaveBeenCalled();
  });
});

describe("useDismissChecklist — mid-flight identity switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("attributes the response to the identity that made the call, not the one live at resolve time", async () => {
    const queryClient = createMutationTestQueryClient();
    const { wrapper, setIdentity } = createSwitchableWrapper(queryClient);
    let releasePut: ((value: OnboardingStatus) => void) | undefined;
    mockApiClient.put.mockImplementationOnce(
      () =>
        new Promise<OnboardingStatus>((resolve) => {
          releasePut = resolve;
        })
    );

    setIdentity({ isLoaded: true, orgId: ORG_A, userId: USER_A });
    const view = renderHook(() => useDismissChecklist(), { wrapper });

    let mutation: Promise<OnboardingStatus | null> | undefined;
    act(() => {
      mutation = view.result.current.mutateAsync();
      mutation.catch(() => undefined);
    });
    await waitFor(() => expect(mockApiClient.put).toHaveBeenCalledTimes(1));

    setIdentity({ isLoaded: true, orgId: ORG_B, userId: USER_A });
    view.rerender();

    await act(async () => {
      releasePut?.(status(true));
      await mutation;
    });

    expect(
      queryClient.getQueryData(onboardingKeys.status(ORG_A, USER_A))
    ).toEqual(status(true));
    expect(
      queryClient.getQueryData(onboardingKeys.status(ORG_B, USER_A))
    ).toBeUndefined();
  });
});

describe("status mutations — a response that does not parse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("useDismissChecklist drops the stale answer instead of keeping it", async () => {
    const queryClient = createMutationTestQueryClient();
    const key = onboardingKeys.status(ORG_A, USER_A);
    queryClient.setQueryData(key, status(false));
    mockApiClient.put.mockResolvedValue({});

    const { result } = renderHook(() => useDismissChecklist(), {
      wrapper: createOnboardingWrapper(queryClient, USER_A),
    });
    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(queryClient.getQueryData(key)).toBeUndefined();
    expect(queryClient.getQueryState(key)?.status).toBe("pending");
  });
});
