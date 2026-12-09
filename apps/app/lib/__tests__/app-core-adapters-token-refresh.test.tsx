import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getToken: vi.fn((_options?: unknown) => Promise.resolve("token")),
}));

vi.mock("@repo/analytics/client", () => ({ useFeatureFlag: () => undefined }));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => ({
    getToken: mocks.getToken,
    isLoaded: true,
    orgId: "org_1",
    userId: "user_1",
  }),
  useOrganization: () => ({ organization: null }),
  useSession: () => ({ session: null }),
  useUser: () => ({ isLoaded: true, user: { id: "user_1" } }),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({ usePath: () => "/acme" }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => new URLSearchParams(),
}));

import { useAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { AppCoreAdapterProvider } from "../app-core-adapters";

describe("web auth adapter token refresh (ISS-9701)", () => {
  beforeEach(() => {
    mocks.getToken.mockClear();
  });

  it("asks Clerk to skip its token cache when the port asks for a refresh", async () => {
    const { result } = renderHook(() => useAuthSnapshot(), {
      wrapper: AppCoreAdapterProvider,
    });

    await expect(result.current.getToken({ forceRefresh: true })).resolves.toBe(
      "token"
    );

    expect(mocks.getToken).toHaveBeenCalledWith({ skipCache: true });
  });

  it("leaves an ordinary token read on the cache", async () => {
    const { result } = renderHook(() => useAuthSnapshot(), {
      wrapper: AppCoreAdapterProvider,
    });

    await result.current.getToken();

    expect(mocks.getToken).toHaveBeenCalledWith();
  });
});
