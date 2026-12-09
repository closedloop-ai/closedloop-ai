import type {
  AgentSessionAnalytics,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  createAgentSessionAnalyticsFixture,
  createAgentSessionUsageSummaryFixture,
} from "../../components/sessions/session-list-fixtures";
import {
  useAgentSessionAnalytics,
  useAgentSessions,
  useAgentSessionUsage,
} from "../../hooks/use-agent-sessions";
import type {
  AgentSessionsChange,
  AgentSessionsDataSource,
} from "../agent-sessions-data-source";
import {
  AgentSessionsLiveBridge,
  INVALIDATION_THROTTLE_MS,
} from "../agent-sessions-live-bridge";
import { AgentSessionsDataSourceProvider } from "../provider";

let hiddenValue = false;
let originalHiddenDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  hiddenValue = false;
  originalHiddenDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "hidden"
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hiddenValue,
  });
});

afterEach(() => {
  vi.useRealTimers();
  if (originalHiddenDescriptor) {
    Object.defineProperty(document, "hidden", originalHiddenDescriptor);
  } else {
    // biome-ignore lint/performance/noDelete: restore jsdom's prototype getter
    delete (document as { hidden?: boolean }).hidden;
  }
});

const STALE_SESSION_ID = "pre-sync-session";
const FRESH_SESSION_ID = "post-sync-session";

type ObservedQuery = {
  status: string;
  sessionIds: readonly string[];
};

function listFakeSource(options: { failAfterFirst?: boolean } = {}) {
  let cb: ((change: AgentSessionsChange) => void) | null = null;
  let calls = 0;
  const source: AgentSessionsDataSource = {
    scope: "local",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => {
      calls += 1;
      if (options.failAfterFirst && calls > 1) {
        return Promise.reject(new Error("sessions list refetch failed"));
      }
      return Promise.resolve({
        items: [
          { id: calls === 1 ? STALE_SESSION_ID : FRESH_SESSION_ID },
        ] as never,
        total: 1,
        viewerScope: "self" as const,
      });
    },
    detail: () => Promise.reject(new Error("unused")),
    usage: () => Promise.reject(new Error("unused")),
    analytics: () => Promise.reject(new Error("unused")),
    pageData: () => Promise.reject(new Error("unused")),
    subscribe: (onChange: (change: AgentSessionsChange) => void) => {
      cb = onChange;
      return () => {
        cb = null;
      };
    },
  };
  return {
    source,
    emit: (change: AgentSessionsChange = {}) => cb?.(change),
    listCalls: () => calls,
  };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderListBridge(source: AgentSessionsDataSource) {
  const observed: ObservedQuery = { status: "idle", sessionIds: [] };

  function ListProbe() {
    const query = useAgentSessions({}, { retry: false });
    observed.status = query.status;
    observed.sessionIds = (query.data?.items ?? []).map((item) => item.id);
    return null;
  }

  render(
    <AppCoreStoryProviders>
      <AgentSessionsDataSourceProvider dataSource={source}>
        <AgentSessionsLiveBridge />
        <ListProbe />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );

  return observed;
}

describe("AgentSessionsLiveBridge list convergence", () => {
  it("replaces stale rows with post-sync rows after a scoped change", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.sessionIds).toEqual([STALE_SESSION_ID]);
    expect(observed.status).toBe("success");

    fake.emit({ sessionId: STALE_SESSION_ID });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(observed.sessionIds).toEqual([FRESH_SESSION_ID]);
    expect(observed.status).toBe("success");
  });

  it("replaces stale rows after a broad change with no session id", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.sessionIds).toEqual([STALE_SESSION_ID]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(observed.sessionIds).toEqual([FRESH_SESSION_ID]);
  });

  it("does not replace rows without a change event", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS * 4);

    expect(fake.listCalls()).toBe(1);
    expect(observed.sessionIds).toEqual([STALE_SESSION_ID]);
  });

  it("surfaces a failed post-sync refetch as an error, never as a settled empty list", async () => {
    const fake = listFakeSource({ failAfterFirst: true });
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.sessionIds).toEqual([STALE_SESSION_ID]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(fake.listCalls()).toBeGreaterThan(1);
    expect(observed.status).toBe("error");
    expect(observed.status).not.toBe("success");
    expect(observed.sessionIds).toEqual([STALE_SESSION_ID]);
  });
});

describe("AgentSessionsLiveBridge Repository-facet convergence", () => {
  it("refreshes the fallback while the usage summary keeps reporting no repositories", async () => {
    const fake = facetFakeSource({ usageRepositories: [] });
    const observed = renderFacetBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.repositories).toEqual([STALE_REPOSITORY]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(fake.usageRepositoriesServed()).toEqual([]);
    expect(observed.repositories).toEqual([FRESH_REPOSITORY]);
  });

  it("issues no fallback read when the summary owns its repositories", async () => {
    const fake = facetFakeSource({ usageRepositories: [SUMMARY_REPOSITORY] });
    const observed = renderFacetBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.repositories).toEqual([SUMMARY_REPOSITORY]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(fake.analyticsCalls()).toBe(0);
    expect(observed.repositories).toEqual([SUMMARY_REPOSITORY]);
  });

  it("does not refresh the fallback without a change event", async () => {
    const fake = facetFakeSource({ usageRepositories: [] });
    const observed = renderFacetBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS * 4);

    expect(fake.analyticsCalls()).toBe(1);
    expect(observed.repositories).toEqual([STALE_REPOSITORY]);
  });
});

const STALE_REPOSITORY = "acme/pre-sync";
const FRESH_REPOSITORY = "acme/post-sync";
const SUMMARY_REPOSITORY = "acme/from-summary";

type ObservedFacet = { repositories: readonly string[] };

function analyticsWithRepository(
  repositoryFullName: string
): AgentSessionAnalytics {
  const base = createAgentSessionAnalyticsFixture(AgentSessionViewerScope.Self);
  return {
    ...base,
    byRepository: base.byRepository.map((row) => ({
      ...row,
      repositoryFullName,
    })),
  };
}

function usageWithRepositories(
  repositoryFullNames: readonly string[]
): AgentSessionUsageSummary {
  const template = createAgentSessionAnalyticsFixture(
    AgentSessionViewerScope.Self
  ).byRepository;
  return createAgentSessionUsageSummaryFixture(AgentSessionViewerScope.Self, {
    byRepository: repositoryFullNames.flatMap((repositoryFullName) =>
      template.map((row) => ({ ...row, repositoryFullName }))
    ),
  });
}

function facetFakeSource(options: { usageRepositories: readonly string[] }) {
  let cb: ((change: AgentSessionsChange) => void) | null = null;
  let analyticsCalls = 0;
  const usage = usageWithRepositories(options.usageRepositories);
  const source: AgentSessionsDataSource = {
    scope: "local",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => Promise.reject(new Error("unused")),
    detail: () => Promise.reject(new Error("unused")),
    usage: () => Promise.resolve(usage),
    analytics: () => {
      analyticsCalls += 1;
      return Promise.resolve(
        analyticsWithRepository(
          analyticsCalls === 1 ? STALE_REPOSITORY : FRESH_REPOSITORY
        )
      );
    },
    pageData: () => Promise.reject(new Error("unused")),
    subscribe: (onChange: (change: AgentSessionsChange) => void) => {
      cb = onChange;
      return () => {
        cb = null;
      };
    },
  };
  return {
    source,
    emit: (change: AgentSessionsChange = {}) => cb?.(change),
    analyticsCalls: () => analyticsCalls,
    usageRepositoriesServed: () =>
      usage.byRepository.map((row) => row.repositoryFullName),
  };
}

function renderFacetBridge(source: AgentSessionsDataSource) {
  const observed: ObservedFacet = { repositories: [] };

  function FacetProbe() {
    const usageQuery = useAgentSessionUsage({}, { retry: false });
    const summaryRepositories = usageQuery.data?.byRepository ?? [];
    const needsFallback =
      usageQuery.data !== undefined && summaryRepositories.length === 0;
    const analyticsQuery = useAgentSessionAnalytics(
      {},
      { enabled: needsFallback, retry: false }
    );
    const rows = needsFallback
      ? (analyticsQuery.data?.byRepository ?? [])
      : summaryRepositories;
    observed.repositories = rows.map((row) => row.repositoryFullName);
    return null;
  }

  render(
    <AppCoreStoryProviders>
      <AgentSessionsDataSourceProvider dataSource={source}>
        <AgentSessionsLiveBridge />
        <FacetProbe />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );

  return observed;
}
