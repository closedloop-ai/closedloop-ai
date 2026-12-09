import { SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enableSessionsPageFeatureFlag,
  resetSessionsPageTestState,
  useAgentSessionsMock,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => {
  const snapshot = {
    getToken: () => Promise.resolve(null),
    isLoaded: true,
    orgId: "org_test",
    userId: "user_test",
  };
  return {
    useAuthSnapshot: () => snapshot,
    useOptionalAuthSnapshot: () => snapshot,
  };
});

const POLL_MS = 30_000;
const SUMMARY_POLL_MS = 120_000;
const BACKOFF_MS = 300_000;

function runningRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: null,
    endedAt: null,
    id: "running",
    lastActivityAt: new Date(),
    startedAt: new Date(),
    status: SESSION_STATUS.ACTIVE,
  });
}

function terminalRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: null,
    endedAt: new Date("2026-08-24T10:00:00.000Z"),
    id: "terminal",
    lastActivityAt: new Date("2026-08-24T10:00:00.000Z"),
    startedAt: new Date("2026-08-24T09:00:00.000Z"),
    status: SESSION_STATUS.INACTIVE,
  });
}

function queryHolding(
  items: ReturnType<typeof runningRow>[],
  status: "error" | "pending" | "success" = "success"
) {
  return { state: { data: { items, total: items.length }, status } };
}

function walkHolding(
  items: ReturnType<typeof runningRow>[],
  status: "error" | "pending" | "success" = "success"
) {
  return { data: { pages: [{ items }], pageParams: [null] }, status };
}

function installedRefetchInterval() {
  const calls = useAgentSessionsMock.mock.calls;
  const options = calls.at(-1)?.[1];
  return options?.refetchInterval;
}

describe("Sessions page — active-row refetch wiring (FEA-4203)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("polls only while a running row is on the page, with the flag on", () => {
    enableSessionsPageFeatureFlag(SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY);
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const refetchInterval = installedRefetchInterval();
    if (typeof refetchInterval !== "function") {
      throw new Error("the page installed no refetchInterval resolver");
    }

    expect(refetchInterval(walkHolding([runningRow()]))).toBe(POLL_MS);
    expect(refetchInterval(walkHolding([terminalRow()]))).toBe(false);
  });

  it("polls the summary read on the 2-minute fallback while a row is running", () => {
    enableSessionsPageFeatureFlag(SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY);
    useAgentSessionsMock.mockReturnValue({
      data: { items: [runningRow()], total: 1 },
      isLoading: false,
      isLoadingError: false,
      isPending: false,
    });
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const usageOptions = useAgentSessionUsageMock.mock.calls.at(-1)?.[1];
    const usageRefetchInterval = usageOptions?.refetchInterval;
    if (typeof usageRefetchInterval !== "function") {
      throw new Error("the page installed no summary refetchInterval resolver");
    }
    expect(usageRefetchInterval(queryHolding([]))).toBe(SUMMARY_POLL_MS);
    expect(usageOptions?.refetchIntervalInBackground).toBe(false);
  });

  it("reads the summary at most twice in the first two minutes with one running row", async () => {
    enableSessionsPageFeatureFlag(SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY);
    useAgentSessionsMock.mockReturnValue({
      data: { items: [runningRow()], total: 1 },
      isLoading: false,
      isLoadingError: false,
      isPending: false,
    });
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });
    const usageRefetchInterval =
      useAgentSessionUsageMock.mock.calls.at(-1)?.[1]?.refetchInterval;
    if (typeof usageRefetchInterval !== "function") {
      throw new Error("the page installed no summary refetchInterval resolver");
    }

    vi.useFakeTimers();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const queryFn = vi.fn(() => Promise.resolve({ total: 1 }));
    const observer = new QueryObserver(client, {
      queryFn,
      queryKey: ["iss-12286-summary-cadence"],
      refetchInterval: usageRefetchInterval,
      refetchIntervalInBackground: true,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    unsubscribe();
    client.clear();

    expect(queryFn.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(queryFn.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("backs the summary cadence off when the summary read is failing", () => {
    enableSessionsPageFeatureFlag(SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY);
    useAgentSessionsMock.mockReturnValue({
      data: { items: [runningRow()], total: 1 },
      isLoading: false,
      isLoadingError: false,
      isPending: false,
    });
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const usageRefetchInterval =
      useAgentSessionUsageMock.mock.calls.at(-1)?.[1]?.refetchInterval;
    if (typeof usageRefetchInterval !== "function") {
      throw new Error("the page installed no summary refetchInterval resolver");
    }
    expect(usageRefetchInterval(queryHolding([], "error"))).toBe(BACKOFF_MS);
    expect(usageRefetchInterval(queryHolding([], "success"))).toBe(
      SUMMARY_POLL_MS
    );
  });

  it("backs the list cadence off when the list read is failing", () => {
    enableSessionsPageFeatureFlag(SESSIONS_ACTIVE_ROW_REFETCH_FEATURE_FLAG_KEY);
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const refetchInterval = installedRefetchInterval();
    if (typeof refetchInterval !== "function") {
      throw new Error("the page installed no refetchInterval resolver");
    }

    expect(refetchInterval(walkHolding([runningRow()], "error"))).toBe(
      BACKOFF_MS
    );
    expect(refetchInterval(walkHolding([runningRow()], "success"))).toBe(
      POLL_MS
    );
  });

  it("does not poll while the window is in the background", () => {
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const options = useAgentSessionsMock.mock.calls.at(-1)?.[1];
    expect(options?.refetchIntervalInBackground).toBe(false);
  });
});
