import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

const sessionsViewHooks = sessionsViewHookMocks();

function readyLocalSourceProbe() {
  return vi.fn(() =>
    Promise.resolve({
      localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
    })
  );
}

function settledPageDataWithRepositories(
  byRepository: { repositoryFullName: string }[] | undefined
) {
  return {
    data: {
      list: listWith([{ id: "s1" }]),
      usage: byRepository === undefined ? undefined : { byRepository },
    },
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  };
}

function lastAnalyticsEnabled(): boolean | undefined {
  const lastCall = sessionsViewHooks.useAgentSessionAnalytics.mock.lastCall;
  return lastCall?.[1]?.enabled;
}

describe("SessionsView analytics Repository-fallback read gate (ISS-5273)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyDefaultSessionsViewHooks();
    installDesktopApiStub({
      getAgentMonitorUrl: readyLocalSourceProbe(),
      onDbChanged: vi.fn(() => undefined),
    });
  });

  afterEach(() => {
    cleanup();
    restoreDesktopApi();
  });

  it("issues no analytics read when usage already owns the Repository facet", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue(
      settledPageDataWithRepositories([
        { repositoryFullName: "closedloop-ai/closedloop-ai" },
      ])
    );

    await renderSessionsView();

    expect(sessionsViewHooks.useAgentSessionAnalytics).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: true })
    );
    expect(lastAnalyticsEnabled()).toBe(false);
  });

  it("still issues the analytics read when usage reports no repositories", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue(
      settledPageDataWithRepositories([])
    );

    await renderSessionsView();

    expect(lastAnalyticsEnabled()).toBe(true);
  });

  it("issues no analytics read while the usage half is missing", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue(
      settledPageDataWithRepositories(undefined)
    );

    await renderSessionsView();

    expect(lastAnalyticsEnabled()).toBe(false);
  });

  it("issues no analytics read before the list has settled, even with no repositories", async () => {
    sessionsViewHooks.useAgentSessionsPageData.mockReturnValue({
      ...settledPageDataWithRepositories([]),
      isFetching: true,
      isPlaceholderData: true,
    });

    await renderSessionsView();

    expect(lastAnalyticsEnabled()).toBe(false);
  });
});
