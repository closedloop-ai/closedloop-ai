import { FEATURE_FLAG_SETTLE_TIMEOUT_MS as FLAG_SETTLE_TIMEOUT_MS } from "@repo/app/shared/components/feature-flag-pending";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebFeatureFlagProvider } from "@/__tests__/helpers/web-feature-flag-provider";
import { FeatureFlagRouteGate } from "../feature-flag-route-gate";

const PAST_SETTLE_DEADLINE_MS = FLAG_SETTLE_TIMEOUT_MS + 1;

const { notFoundMock, useFeatureFlagMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useFeatureFlagMock: vi.fn(),
}));

const { useFeatureFlagsLoadedMock, usePostHogDistinctIdMock } = vi.hoisted(
  () => ({
    useFeatureFlagsLoadedMock: vi.fn(),
    usePostHogDistinctIdMock: vi.fn(),
  })
);

const { postHogState } = vi.hoisted(() => ({ postHogState: { live: true } }));

const { useUserMock } = vi.hoisted(() => ({ useUserMock: vi.fn() }));

const { useOrgPathMock } = vi.hoisted(() => ({
  useOrgPathMock: vi.fn(() => (path: string) => `/org-slug${path}`),
}));

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => useOrgPathMock(),
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({
    children,
    href,
    className,
  }: {
    children: ReactNode;
    href: string;
    className?: string;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
}));

vi.mock("@repo/analytics/client", () => ({
  get postHogFeatureFlagsEnabled() {
    return postHogState.live;
  },
  useFeatureFlag: (flag: string) => useFeatureFlagMock(flag),
  useFeatureFlagsLoaded: () => useFeatureFlagsLoadedMock(),
  usePostHogDistinctId: () => usePostHogDistinctIdMock(),
}));

vi.mock("@repo/auth/client", () => ({
  useUser: () => useUserMock(),
}));

const TEST_FLAG = "sessions-nav";
const GATED_CHILD_TEXT = "Gated body";
const PENDING_CHROME_TEXT = "Route chrome";
const IDENTIFIED_USER_ID = "user_identified_123";

function GatedChild() {
  return <div>{GATED_CHILD_TEXT}</div>;
}

function settledIdentifiedState() {
  useUserMock.mockReturnValue({
    isLoaded: true,
    user: { id: IDENTIFIED_USER_ID },
  });
  useFeatureFlagsLoadedMock.mockReturnValue(true);
  usePostHogDistinctIdMock.mockReturnValue(IDENTIFIED_USER_ID);
}

function renderGate() {
  return render(
    <FeatureFlagRouteGate
      flag={TEST_FLAG}
      pending={<div>{PENDING_CHROME_TEXT}</div>}
    >
      <GatedChild />
    </FeatureFlagRouteGate>,
    { wrapper: WebFeatureFlagProvider }
  );
}

describe("FeatureFlagRouteGate", () => {
  beforeEach(() => {
    notFoundMock.mockClear();
    useFeatureFlagMock.mockReset();
    useFeatureFlagsLoadedMock.mockReset();
    usePostHogDistinctIdMock.mockReset();
    useUserMock.mockReset();
    postHogState.live = true;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("degrades a resolved-off flag to notFound() for the identified user, never a blank body", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    expect(() => renderGate()).toThrow("NEXT_NOT_FOUND");

    expect(notFoundMock).toHaveBeenCalled();
    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
  });

  it("renders the real body when the flag resolves on", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue({ enabled: true });

    renderGate();

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("renders neither the body nor notFound() while the flag is still resolving", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue(undefined);

    renderGate();

    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("renders the pending chrome (not nothing) while the flag is still resolving", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue(undefined);

    renderGate();

    expect(screen.getByText(PENDING_CHROME_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("swaps the pending chrome for the real body once the flag resolves on", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue({ enabled: true });

    renderGate();

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(PENDING_CHROME_TEXT)).not.toBeInTheDocument();
  });

  it("does NOT 404 on a false flag while the user is not yet identified in PostHog (anonymous bootstrap)", () => {
    useUserMock.mockReturnValue({
      isLoaded: true,
      user: { id: IDENTIFIED_USER_ID },
    });
    useFeatureFlagsLoadedMock.mockReturnValue(true);
    usePostHogDistinctIdMock.mockReturnValue("anon_cookie_id");
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    renderGate();

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByText(PENDING_CHROME_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
  });

  it("does NOT 404 on a false flag while PostHog has not finished loading the identified flags", () => {
    useUserMock.mockReturnValue({
      isLoaded: true,
      user: { id: IDENTIFIED_USER_ID },
    });
    useFeatureFlagsLoadedMock.mockReturnValue(false);
    usePostHogDistinctIdMock.mockReturnValue(IDENTIFIED_USER_ID);
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    renderGate();

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByText(PENDING_CHROME_TEXT)).toBeInTheDocument();
  });

  it("renders the body when the flag was false pre-identify but resolves on after identify (false→true)", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue({ enabled: true });

    renderGate();

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("renders the body immediately on an enabled flag even before the identify handshake settles", () => {
    useUserMock.mockReturnValue({ isLoaded: false, user: undefined });
    useFeatureFlagsLoadedMock.mockReturnValue(false);
    usePostHogDistinctIdMock.mockReturnValue(undefined);
    useFeatureFlagMock.mockReturnValue({ enabled: true });

    renderGate();

    expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("404s a false flag immediately in a build with no PostHog key, where there is no handshake to wait on", () => {
    postHogState.live = false;
    useUserMock.mockReturnValue({
      isLoaded: true,
      user: { id: IDENTIFIED_USER_ID },
    });
    useFeatureFlagsLoadedMock.mockReturnValue(true);
    usePostHogDistinctIdMock.mockReturnValue(undefined);
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    expect(() => renderGate()).toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("404s a signed-out user on a false flag once flags have loaded (no user id to wait on)", () => {
    useUserMock.mockReturnValue({ isLoaded: true, user: null });
    useFeatureFlagsLoadedMock.mockReturnValue(true);
    usePostHogDistinctIdMock.mockReturnValue("anon_cookie_id");
    useFeatureFlagMock.mockReturnValue({ enabled: false });

    expect(() => renderGate()).toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalled();
  });

  describe("bounded settle deadline", () => {
    it("degrades a never-resolving flag to a stated unavailable state, not a blank void", () => {
      vi.useFakeTimers();
      settledIdentifiedState();
      useFeatureFlagMock.mockReturnValue(undefined);

      renderGate();
      act(() => {
        vi.advanceTimersByTime(PAST_SETTLE_DEADLINE_MS);
      });

      expect(screen.getByText("Couldn't load this page")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Try again" })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Back to dashboard" })
      ).toBeInTheDocument();
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
      expect(notFoundMock).not.toHaveBeenCalled();
    });

    it("never 404s at the deadline while the identify handshake is unsettled (FEA-4228 must not regress)", () => {
      vi.useFakeTimers();
      useUserMock.mockReturnValue({
        isLoaded: true,
        user: { id: IDENTIFIED_USER_ID },
      });
      useFeatureFlagsLoadedMock.mockReturnValue(true);
      usePostHogDistinctIdMock.mockReturnValue("anon_cookie_id");
      useFeatureFlagMock.mockReturnValue({ enabled: false });

      renderGate();
      expect(notFoundMock).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(PAST_SETTLE_DEADLINE_MS);
      });

      expect(screen.getByText("Couldn't load this page")).toBeInTheDocument();
      expect(notFoundMock).not.toHaveBeenCalled();
      expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
    });

    it("still 404s a settled resolved-off flag, without waiting for the deadline", () => {
      vi.useFakeTimers();
      settledIdentifiedState();
      useFeatureFlagMock.mockReturnValue({ enabled: false });

      expect(() => renderGate()).toThrow("NEXT_NOT_FOUND");
      expect(notFoundMock).toHaveBeenCalled();
    });

    it("still renders the body when the flag resolves on before the deadline", () => {
      vi.useFakeTimers();
      settledIdentifiedState();
      useFeatureFlagMock.mockReturnValue({ enabled: true });

      renderGate();
      act(() => {
        vi.advanceTimersByTime(PAST_SETTLE_DEADLINE_MS);
      });

      expect(screen.getByText(GATED_CHILD_TEXT)).toBeInTheDocument();
      expect(notFoundMock).not.toHaveBeenCalled();
    });

    it("clears the settle timer on unmount", () => {
      vi.useFakeTimers();
      settledIdentifiedState();
      useFeatureFlagMock.mockReturnValue(undefined);

      const { unmount } = renderGate();
      unmount();

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("defaults `pending` to a visible loading state, never a blank region", () => {
    settledIdentifiedState();
    useFeatureFlagMock.mockReturnValue(undefined);

    render(
      <FeatureFlagRouteGate flag={TEST_FLAG}>
        <GatedChild />
      </FeatureFlagRouteGate>,
      { wrapper: WebFeatureFlagProvider }
    );

    expect(
      screen.getByRole("status", { name: "Loading page" })
    ).toBeInTheDocument();
    expect(screen.queryByText(GATED_CHILD_TEXT)).not.toBeInTheDocument();
  });
});
