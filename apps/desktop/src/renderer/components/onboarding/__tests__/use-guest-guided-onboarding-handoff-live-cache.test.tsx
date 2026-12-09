import { OnboardingAccountMode } from "@repo/api/src/types/onboarding-analytics";
import { guidedOnboardingSnapshotSchema } from "@repo/api/src/types/onboarding-guided";
import {
  KnownFlag,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { ApiError } from "@repo/app/shared/api/api-error";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { useGuestGuidedOnboardingHandoff } from "../use-guest-guided-onboarding-handoff";
import {
  firstRunServerSnapshot,
  ORG_ID,
  seedGuestRecord,
  USER_ID,
} from "./guest-guided-onboarding-handoff-fixtures";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get, post: mocks.post }),
}));

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useAuthSnapshot: () => authSnapshot(),
  useOptionalAuthSnapshot: () => authSnapshot(),
}));

beforeEach(() => {
  stubLocalStorage();
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(firstRunServerSnapshot());
});

describe("useGuestGuidedOnboardingHandoff against a live query cache", () => {
  it("keeps the guest's position after the shared hook invalidates and re-reads", async () => {
    seedGuestRecord();
    mocks.post.mockRejectedValue(new ApiError("Network error", 0));

    const { result } = renderHandoff();

    await waitFor(() => {
      expect(result.current?.snapshot?.state.phase).toBe(
        OnboardingPhase.Account
      );
    });

    await waitFor(() => {
      expect(mocks.get.mock.calls.length).toBeGreaterThan(1);
    });
    expect(result.current?.snapshot?.state.phase).toBe(OnboardingPhase.Account);
    expect(result.current?.snapshot?.revision).toBe(0);
  });

  it("uses a server fixture the production schema accepts", () => {
    expect(() =>
      guidedOnboardingSnapshotSchema.parse(firstRunServerSnapshot())
    ).not.toThrow();
  });

  it("hands the mount back to the server when the API refuses the command", async () => {
    seedGuestRecord();
    mocks.post.mockRejectedValue(new ApiError("refused", 400));

    const { result } = renderHandoff();

    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(result.current).toBeUndefined();
    });
  });
});

function renderHandoff() {
  return renderHook(
    () =>
      useGuestGuidedOnboardingHandoff({
        accountMode: [OnboardingAccountMode.SignedIn],
        active: true,
        analysisStarted: true,
        onDashboardAvailable: () => undefined,
        organizationId: ORG_ID,
        syncConsentRecorded: KnownFlag.Yes,
        userId: USER_ID,
      }),
    { wrapper: withQueryClient }
  );
}

function authSnapshot() {
  return {
    getToken: () => Promise.resolve(null),
    isLoaded: true,
    orgId: ORG_ID,
    userId: USER_ID,
  };
}

function withQueryClient({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
