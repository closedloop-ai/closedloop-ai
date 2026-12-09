import { useFeatureFlag as usePostHogFeatureFlag } from "@posthog/next";
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CustomerViewState, suppressesFeatureFlag } from "./customer-view";

vi.mock("@posthog/next", () => ({
  useFeatureFlag: vi.fn(),
  usePostHog: vi.fn(),
}));

const FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY =
  "closedloop:feature-flags-fail-open";
const INTERNAL_FLAG = "sessions-grid-fold-legibility";
const ESCAPE_HATCH_FLAG = "dev-mode";
const EXEMPT_FLAG_KEYS: readonly string[] = [ESCAPE_HATCH_FLAG];

afterEach(() => {
  cleanup();
  localStorage.removeItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY);
  vi.mocked(usePostHogFeatureFlag).mockReset();
});

describe("suppressesFeatureFlag", () => {
  it("suppresses a non-exempt key only while active", () => {
    expect(suppressesFeatureFlag(customerView(true), INTERNAL_FLAG)).toBe(true);
    expect(suppressesFeatureFlag(customerView(false), INTERNAL_FLAG)).toBe(
      false
    );
  });

  it("never suppresses the escape-hatch key", () => {
    expect(suppressesFeatureFlag(customerView(true), ESCAPE_HATCH_FLAG)).toBe(
      false
    );
  });
});

describe("useFeatureFlag under the customer view", () => {
  it("resolves an enabled internal flag to a SETTLED false", async () => {
    mockPostHogEnabled();

    const { result } = await renderCustomerView(INTERNAL_FLAG, true);

    expect(result.current).toEqual({
      key: INTERNAL_FLAG,
      enabled: false,
      variant: undefined,
      payload: undefined,
    });
  });

  it("leaves that same enabled flag alone when the view is inactive", async () => {
    mockPostHogEnabled();

    const { result } = await renderCustomerView(INTERNAL_FLAG, false);

    expect(result.current?.enabled).toBe(true);
  });

  it("lets the escape-hatch flag resolve normally while suppressing", async () => {
    mockPostHogEnabled();

    const { result } = await renderCustomerView(ESCAPE_HATCH_FLAG, true);

    expect(result.current?.enabled).toBe(true);
  });

  it("settles a flag PostHog has not answered for yet", async () => {
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const suppressed = await renderCustomerView(INTERNAL_FLAG, true);
    const unsuppressed = await renderCustomerView(INTERNAL_FLAG, false);

    expect(suppressed.result.current).toMatchObject({ enabled: false });
    expect(unsuppressed.result.current).toBeUndefined();
  });

  it("is not defeated by the blanket QA fail-open key", async () => {
    localStorage.setItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY, "true");
    vi.mocked(usePostHogFeatureFlag).mockReturnValue(undefined);

    const { result } = await renderCustomerView(INTERNAL_FLAG, true);

    expect(result.current?.enabled).toBe(false);
  });

  it("suppresses a flag key it has never been told about", async () => {
    mockPostHogEnabled();

    const { result } = await renderCustomerView(
      "a-flag-invented-tomorrow",
      true
    );

    expect(result.current?.enabled).toBe(false);
  });

  it("suppresses every key, the escape hatch included, when no exempt keys are passed", async () => {
    mockPostHogEnabled();
    const { useFeatureFlag, CustomerViewProvider } =
      await loadClientWithPostHogEnabled();

    const { result } = renderHook(() => useFeatureFlag(ESCAPE_HATCH_FLAG), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CustomerViewProvider active>{children}</CustomerViewProvider>
      ),
    });

    expect(result.current?.enabled).toBe(false);
  });
});

function mockPostHogEnabled() {
  vi.mocked(usePostHogFeatureFlag).mockImplementation((key: string) => ({
    key,
    enabled: true,
    variant: undefined,
    payload: undefined,
  }));
}

function customerView(active: boolean): CustomerViewState {
  return { active, exemptFlagKeys: new Set(EXEMPT_FLAG_KEYS) };
}

async function loadClientWithPostHogEnabled() {
  const originalPostHogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  process.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  vi.resetModules();

  try {
    const [client, customerViewModule] = await Promise.all([
      import("./client"),
      import("./customer-view"),
    ]);
    return {
      useFeatureFlag: client.useFeatureFlag,
      CustomerViewProvider: customerViewModule.CustomerViewProvider,
    };
  } finally {
    if (originalPostHogKey === undefined) {
      Reflect.deleteProperty(process.env, "NEXT_PUBLIC_POSTHOG_KEY");
    } else {
      process.env.NEXT_PUBLIC_POSTHOG_KEY = originalPostHogKey;
    }
  }
}

async function renderCustomerView(flagKey: string, active: boolean) {
  const { useFeatureFlag, CustomerViewProvider } =
    await loadClientWithPostHogEnabled();

  return renderHook(() => useFeatureFlag(flagKey), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <CustomerViewProvider active={active} exemptFlagKeys={EXEMPT_FLAG_KEYS}>
        {children}
      </CustomerViewProvider>
    ),
  });
}
