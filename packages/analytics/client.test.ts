import {
  usePostHog,
  useFeatureFlag as usePostHogFeatureFlag,
} from "@posthog/next";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { FeatureFlagsCallback } from "posthog-js";
import type { PostHog } from "posthog-js/react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY } from "./feature-flag-storage-contract.mts";

const FALLBACK_FEATURE_FLAGS_STORAGE_KEY = "closedloop:e2e-feature-flags";
const SAMPLE_FLAG_KEY = "sample-feature-flag";

it("keeps the fail-open storage key on the established local QA contract", () => {
  expect(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY).toBe(
    "closedloop:feature-flags-fail-open"
  );
});

vi.mock("@posthog/next", () => ({
  useFeatureFlag: vi.fn(),
  usePostHog: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.removeItem(FALLBACK_FEATURE_FLAGS_STORAGE_KEY);
  localStorage.removeItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY);
  vi.mocked(usePostHogFeatureFlag).mockReset();
  vi.mocked(usePostHog).mockReset();
});

describe("useFeatureFlag fallback (PostHog disabled)", () => {
  it("resolves an unpinned flag DISABLED with no fixture and no opt-in", async () => {
    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag(SAMPLE_FLAG_KEY)).toMatchObject({
      enabled: false,
      key: SAMPLE_FLAG_KEY,
    });
  });

  it("still fails open to enabled when the blanket opt-in key is set", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");

    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag(SAMPLE_FLAG_KEY)).toMatchObject({
      enabled: true,
      key: SAMPLE_FLAG_KEY,
    });
  });

  it("gives the blanket opt-in precedence over a coexisting fixture", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({ "branch-detail-metric-honesty": false })
    );
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");

    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: true,
      key: "branch-detail-metric-honesty",
    });
    expect(readFeatureFlag(SAMPLE_FLAG_KEY)).toMatchObject({
      enabled: true,
      key: SAMPLE_FLAG_KEY,
    });
  });

  it("uses exact E2E fixture flags when PostHog is disabled", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({
        "branch-detail-metric-honesty": true,
        "interactive-chat": false,
      })
    );

    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: true,
      key: "branch-detail-metric-honesty",
    });
    expect(readFeatureFlag("interactive-chat")).toMatchObject({
      enabled: false,
      key: "interactive-chat",
    });
    expect(readFeatureFlag(SAMPLE_FLAG_KEY)).toMatchObject({
      enabled: false,
      key: SAMPLE_FLAG_KEY,
    });
  });

  it("resolves disabled when the E2E fixture is malformed", async () => {
    localStorage.setItem(FALLBACK_FEATURE_FLAGS_STORAGE_KEY, "{");

    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: false,
      key: "branch-detail-metric-honesty",
    });
  });

  it("ignores the whole E2E fixture when any value is not a boolean", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({
        "branch-detail-metric-honesty": true,
        "branch-detail-page": "yes",
      })
    );

    const { readFeatureFlag } = await importClientWithPostHogDisabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: false,
      key: "branch-detail-metric-honesty",
    });
  });

  it("hydrates unresolved like the server, then applies the fixture", async () => {
    const { useFeatureFlag } = await importClientWithPostHogDisabled();
    const Probe = () =>
      createElement(
        "div",
        useFeatureFlag(SAMPLE_FLAG_KEY)?.enabled === true
          ? { "data-flag": "on" }
          : null,
        "body"
      );
    const container = document.createElement("div");
    container.innerHTML = renderToString(createElement(Probe));
    expect(container.querySelector("[data-flag]")).toBeNull();
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({ [SAMPLE_FLAG_KEY]: true })
    );
    document.body.append(container);

    const root = await act(async () =>
      hydrateRoot(container, createElement(Probe))
    );

    expect(container.querySelector("[data-flag='on']")).not.toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it("ignores mutable E2E fixtures when PostHog is enabled", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({ "branch-detail-page": true })
    );
    vi.mocked(usePostHogFeatureFlag).mockReturnValue({
      enabled: false,
      key: "branch-detail-page",
      payload: undefined,
      variant: undefined,
    });

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-page")).toMatchObject({
      enabled: false,
      key: "branch-detail-page",
    });
  });
});

describe("useFeatureFlag QA fail-open (PostHog enabled but unresolved)", () => {
  it("stays unresolved (undefined) with no opt-in — production behavior unchanged", async () => {
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toBeUndefined();
  });

  it("fails open to enabled when the blanket opt-in key is set", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: true,
      key: "branch-detail-metric-honesty",
    });
  });

  it("uses the E2E fixture for unresolved flags even under prod PostHog", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({
        "branch-detail-metric-honesty": true,
        "interactive-chat": false,
      })
    );
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: true,
    });
    expect(readFeatureFlag("interactive-chat")).toMatchObject({
      enabled: false,
    });
  });

  it("gives the blanket opt-in precedence over a coexisting fixture", async () => {
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({ "branch-detail-metric-honesty": false })
    );
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toMatchObject({
      enabled: true,
      key: "branch-detail-metric-honesty",
    });
    expect(readFeatureFlag(SAMPLE_FLAG_KEY)).toMatchObject({
      enabled: true,
      key: SAMPLE_FLAG_KEY,
    });
  });

  it("never overrides a real resolved value even with the opt-in set", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");
    vi.mocked(usePostHogFeatureFlag).mockReturnValue({
      enabled: false,
      key: "branch-detail-page",
      payload: undefined,
      variant: undefined,
    });

    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-page")).toMatchObject({
      enabled: false,
      key: "branch-detail-page",
    });
  });
});

describe("analytics client normalization and runtime selection", () => {
  it("normalizes PostHog boolean and variant results", async () => {
    vi.mocked(usePostHogFeatureFlag)
      .mockReturnValueOnce(true as never)
      .mockReturnValueOnce("treatment" as never);
    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("boolean-flag")).toEqual({
      key: "boolean-flag",
      enabled: true,
      variant: undefined,
      payload: undefined,
    });
    expect(readFeatureFlag("variant-flag")).toEqual({
      key: "variant-flag",
      enabled: true,
      variant: "treatment",
      payload: undefined,
    });
  });

  it("returns a no-op client without PostHog and the hook client with PostHog", async () => {
    const disabledModule = await importClientWithPostHogDisabled();
    const disabledClient = disabledModule.useAnalytics();

    expect(disabledClient.capture("disabled-event")).toBeUndefined();
    expect(disabledClient.reset()).toBeUndefined();
    expect(disabledClient.identify("disabled-user")).toBeUndefined();

    const posthogClient = { capture: vi.fn() };
    vi.mocked(usePostHog).mockReturnValue(posthogClient as never);
    const enabledModule = await importClientWithPostHogEnabled();

    expect(enabledModule.useAnalytics()).toBe(posthogClient);
  });

  it("keeps unresolved flags closed when browser storage is unavailable", async () => {
    vi.stubGlobal("localStorage", undefined);
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);
    const { readFeatureFlag } = await importClientWithPostHogEnabled();

    expect(readFeatureFlag("branch-detail-metric-honesty")).toBeUndefined();
  });

  it("keeps unresolved flags closed with no window at all", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");
    localStorage.setItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY,
      JSON.stringify({ "branch-detail-metric-honesty": true })
    );
    vi.stubGlobal("window", undefined);
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);
    const { useFeatureFlag } = await importClientWithPostHogEnabled();

    const markup = renderToString(
      createElement(() =>
        createElement(
          "span",
          null,
          String(useFeatureFlag("branch-detail-metric-honesty"))
        )
      )
    );

    expect(markup).toContain("undefined");
  });
});

describe("PostHog readiness hooks", () => {
  it("reports loaded immediately and skips subscriptions when PostHog is disabled", async () => {
    const onFeatureFlags = vi.fn();
    vi.mocked(usePostHog).mockReturnValue({ onFeatureFlags } as never);
    const { useFeatureFlagsLoaded, usePostHogDistinctId } =
      await importClientWithPostHogDisabled();

    const loaded = renderHook(() => useFeatureFlagsLoaded());
    const distinctId = renderHook(() => usePostHogDistinctId());

    expect(loaded.result.current).toBe(true);
    expect(distinctId.result.current).toBeUndefined();
    expect(onFeatureFlags).not.toHaveBeenCalled();
  });

  it("tracks feature-flag readiness and unsubscribes on unmount", async () => {
    let featureFlagsLoaded: (() => void) | undefined;
    const unsubscribe = vi.fn();
    vi.mocked(usePostHog).mockReturnValue({
      onFeatureFlags: vi.fn((callback: () => void) => {
        featureFlagsLoaded = callback;
        return unsubscribe;
      }),
    } as never);
    const { useFeatureFlagsLoaded } = await importClientWithPostHogEnabled();

    const hook = renderHook(() => useFeatureFlagsLoaded());
    expect(hook.result.current).toBe(false);

    act(() => featureFlagsLoaded?.());
    expect(hook.result.current).toBe(true);
    hook.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe("usePostHogDistinctId across a failed post-identify flag load", () => {
  afterEach(() => {
    vi.mocked(usePostHog).mockReset();
  });

  it("keeps reporting the anonymous id when the post-identify /flags load errors", async () => {
    const { usePostHogDistinctId } = await importClientWithPostHogEnabled();
    const posthog = stubPostHogFlagsClient(ANONYMOUS_DISTINCT_ID);

    const { result } = renderHook(() => usePostHogDistinctId());

    act(() => {
      posthog.fireFeatureFlags();
    });
    expect(result.current).toBe(ANONYMOUS_DISTINCT_ID);

    posthog.setDistinctId(IDENTIFIED_DISTINCT_ID);
    act(() => {
      posthog.fireFeatureFlags({ errorsLoading: true });
    });
    expect(result.current).toBe(ANONYMOUS_DISTINCT_ID);

    act(() => {
      posthog.fireFeatureFlags();
    });
    expect(result.current).toBe(IDENTIFIED_DISTINCT_ID);
  });
});

const ANONYMOUS_DISTINCT_ID = "anon_cookie_id";
const IDENTIFIED_DISTINCT_ID = "user_identified_1";

function stubPostHogFlagsClient(initialDistinctId: string) {
  let distinctId = initialDistinctId;
  let handler: FeatureFlagsCallback | undefined;

  const client: Pick<PostHog, "get_distinct_id" | "onFeatureFlags"> = {
    get_distinct_id: () => distinctId,
    onFeatureFlags: (callback: FeatureFlagsCallback) => {
      handler = callback;
      return () => {
        handler = undefined;
      };
    },
  };
  vi.mocked(usePostHog).mockReturnValue(client as PostHog);

  return {
    setDistinctId: (next: string) => {
      distinctId = next;
    },
    fireFeatureFlags: (context?: { errorsLoading?: boolean }) => {
      if (!handler) {
        throw new Error("No onFeatureFlags handler was subscribed");
      }
      handler([], {}, context);
    },
  };
}

function featureFlagReader(useFeatureFlag: (flag: string) => unknown) {
  return (flag: string) => {
    const { result, unmount } = renderHook(() => useFeatureFlag(flag));
    const value = result.current;
    unmount();
    return value;
  };
}

async function importClientWithPostHogDisabled() {
  const originalPostHogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
  vi.resetModules();

  try {
    const clientModule = await import("./client");
    return {
      ...clientModule,
      readFeatureFlag: featureFlagReader(clientModule.useFeatureFlag),
    };
  } finally {
    if (originalPostHogKey === undefined) {
      Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_KEY = originalPostHogKey;
    }
  }
}

async function importClientWithPostHogEnabled() {
  const originalPostHogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  vi.resetModules();

  try {
    const clientModule = await import("./client");
    return {
      ...clientModule,
      readFeatureFlag: featureFlagReader(clientModule.useFeatureFlag),
    };
  } finally {
    if (originalPostHogKey === undefined) {
      Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_KEY = originalPostHogKey;
    }
  }
}
