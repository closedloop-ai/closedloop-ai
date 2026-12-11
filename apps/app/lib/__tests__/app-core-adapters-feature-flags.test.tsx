import { cleanup, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const GATED_CHILD_TEXT = "gated surface";

const UNPINNED_FLAG = "iss-5946-unpinned-probe";

const FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY =
  "closedloop:feature-flags-fail-open";

const FALLBACK_FEATURE_FLAGS_STORAGE_KEY = "closedloop:e2e-feature-flags";

const posthogMocks = vi.hoisted(() => ({
  useFeatureFlag: vi.fn(),
  usePostHog: vi.fn(),
}));

vi.mock("@posthog/next", () => posthogMocks);

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  cleanup();
  localStorage.removeItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY);
  localStorage.removeItem(FALLBACK_FEATURE_FLAGS_STORAGE_KEY);
  posthogMocks.useFeatureFlag.mockReset();
  posthogMocks.usePostHog.mockReset();
  vi.resetModules();
});

describe("web feature-flag chain with no PostHog key", () => {
  it("keeps an unpinned gated surface off screen", async () => {
    await renderGatedChild({ postHogKey: undefined });

    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
  });

  it("renders that same gated surface once the blanket QA opt-in is set", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");

    await renderGatedChild({ postHogKey: undefined });

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
  });
});

describe("web feature-flag chain with PostHog configured", () => {
  it("keeps a gated surface closed while the flag is unresolved", async () => {
    posthogMocks.useFeatureFlag.mockReturnValue(undefined);

    await renderGatedChild({ postHogKey: "phc_test" });

    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
    expect(posthogMocks.useFeatureFlag).toHaveBeenCalledWith(UNPINNED_FLAG);
  });

  it("opens that same gated surface when PostHog resolves the flag true", async () => {
    posthogMocks.useFeatureFlag.mockReturnValue({
      key: UNPINNED_FLAG,
      enabled: true,
      variant: undefined,
      payload: undefined,
    });

    await renderGatedChild({ postHogKey: "phc_test" });

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
  });
});

describe("feature-flag readiness port", () => {
  it("withholds readiness while PostHog has not answered", async () => {
    posthogMocks.useFeatureFlag.mockReturnValue(undefined);

    await renderGateProbe({ postHogKey: "phc_test" });

    expect(screen.getByText(GATE_PENDING_TEXT)).toBeInTheDocument();
  });

  it("reports ready once PostHog answers, even with the flag closed", async () => {
    posthogMocks.useFeatureFlag.mockReturnValue({
      key: UNPINNED_FLAG,
      enabled: false,
      variant: undefined,
      payload: undefined,
    });

    await renderGateProbe({ postHogKey: "phc_test" });

    expect(screen.getByText(GATE_READY_TEXT)).toBeInTheDocument();
  });
});

describe("local-trusted auth adapter wiring", () => {
  it("serves a loaded synthetic auth snapshot without waiting for Clerk", async () => {
    await withPostHogKey(undefined, async () => {
      const { AppCoreAdapterProvider } = await import("../app-core-adapters");
      const { useAuthSnapshot } = await import(
        "@repo/app/shared/auth/use-auth-snapshot"
      );

      function AuthProbe() {
        const { getToken, isLoaded, orgId, userId } = useAuthSnapshot();
        const [token, setToken] = useState("pending");

        useEffect(() => {
          getToken().then((value) => {
            setToken(value ? "token-present" : "token-null");
          });
        }, [getToken]);

        return <>{`${isLoaded}:${userId}:${orgId}:${token}`}</>;
      }

      render(
        <AppCoreAdapterProvider
          localTrustedAuthIdentity={{
            orgId: "org_e2e_local_trusted",
            orgSlug: "closedloop-ai",
            userId: "user_e2e_local_trusted",
          }}
        >
          <AuthProbe />
        </AppCoreAdapterProvider>
      );
    });

    expect(
      await screen.findByText(
        "true:user_e2e_local_trusted:org_e2e_local_trusted:token-present"
      )
    ).toBeInTheDocument();
  });
});

const GATE_PENDING_TEXT = "flag pending";
const GATE_READY_TEXT = "flag ready";

async function withPostHogKey<T>(
  postHogKey: string | undefined,
  renderUnderKey: () => Promise<T>
): Promise<T> {
  const originalPostHogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (postHogKey === undefined) {
    Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
  } else {
    process.env.NEXT_PUBLIC_POSTHOG_KEY = postHogKey;
  }
  vi.resetModules();

  try {
    return await renderUnderKey();
  } finally {
    if (originalPostHogKey === undefined) {
      Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_KEY = originalPostHogKey;
    }
  }
}

function renderGatedChild({ postHogKey }: { postHogKey?: string }) {
  return withPostHogKey(postHogKey, async () => {
    const { AppCoreAdapterProvider } = await import("../app-core-adapters");
    const { FeatureFlagged } = await import(
      "@repo/app/shared/feature-flags/feature-flagged"
    );

    return render(
      <AppCoreAdapterProvider>
        <FeatureFlagged flag={UNPINNED_FLAG}>{GATED_CHILD_TEXT}</FeatureFlagged>
      </AppCoreAdapterProvider>
    );
  });
}

function renderGateProbe({ postHogKey }: { postHogKey?: string }) {
  return withPostHogKey(postHogKey, async () => {
    const { AppCoreAdapterProvider } = await import("../app-core-adapters");
    const { useFeatureFlagGate } = await import(
      "@repo/app/shared/feature-flags/use-feature-flag-enabled"
    );

    function ReadinessProbe() {
      const { isReady } = useFeatureFlagGate(UNPINNED_FLAG);
      return <>{isReady ? GATE_READY_TEXT : GATE_PENDING_TEXT}</>;
    }

    return render(
      <AppCoreAdapterProvider>
        <ReadinessProbe />
      </AppCoreAdapterProvider>
    );
  });
}
