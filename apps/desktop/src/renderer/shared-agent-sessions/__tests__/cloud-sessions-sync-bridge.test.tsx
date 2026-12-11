import type { AgentSessionAnalytics } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { createAgentSessionAnalyticsFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import {
  useAgentSessionAnalytics,
  useAgentSessions,
} from "@repo/app/agents/hooks/use-agent-sessions";
import { LIVE_BRIDGE_INVALIDATION_THROTTLE_MS } from "@repo/app/shared/hooks/use-live-query-bridge";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRuntimeStatusPollForTests } from "../../hooks/use-runtime-status-poll";
import { CloudSessionsSyncBridge } from "../cloud-sessions-sync-bridge";

const RUNTIME_POLL_MS = 1000;
const PRE_SYNC_REPOSITORY = "acme/pre-sync";
const POST_SYNC_REPOSITORY = "acme/post-sync";

type ObservedRepositories = { repositories: readonly string[] };

type SyncSample = {
  identified: boolean;
  pendingBackfillSessions: number;
  pendingIncrementalSessions: number;
  backfilling: boolean;
  caughtUp: boolean;
  deadLetteredSessions: number;
  deliveredSessions?: number | null;
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

let sample: SyncSample = syncing(0);
let getRuntimeStatus = vi.fn();
let hiddenValue = false;
let originalHiddenDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  sample = syncing(0);
  getRuntimeStatus = vi.fn(() => Promise.resolve({ cloudSync: sample }));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getRuntimeStatus },
    writable: true,
  });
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
  cleanup();
  __resetRuntimeStatusPollForTests();
  vi.useRealTimers();
  if (originalHiddenDescriptor) {
    Object.defineProperty(document, "hidden", originalHiddenDescriptor);
  } else {
    // biome-ignore lint/performance/noDelete: restore jsdom's prototype getter
    delete (document as { hidden?: boolean }).hidden;
  }
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("CloudSessionsSyncBridge", () => {
  it("refreshes the cloud list when the upsync lane lands rows", async () => {
    const fake = cloudSource();
    sample = syncing(5);
    render(harness(fake.source));
    await settle();

    await advance(RUNTIME_POLL_MS);
    expect(fake.listCalls()).toBe(1);

    sample = syncing(3);
    await advance(RUNTIME_POLL_MS);
    await settle();

    expect(fake.listCalls()).toBe(2);
  });

  it("refreshes when the lane keeps delivering at a steady queue depth", async () => {
    const fake = cloudSource();
    sample = { ...syncing(5), deliveredSessions: 10 };
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);
    expect(fake.listCalls()).toBe(1);

    sample = { ...syncing(5), deliveredSessions: 12 };
    await advance(RUNTIME_POLL_MS);
    await settle();

    expect(fake.listCalls()).toBe(2);
  });

  it("refreshes across a compute-target switch and on the rehydrated identity", async () => {
    const fake = cloudSource();
    sample = { ...syncing(5), deliveredSessions: 500 };
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);
    expect(fake.listCalls()).toBe(1);

    sample = { ...syncing(5), deliveredSessions: null };
    await advance(RUNTIME_POLL_MS);
    await advance(LIVE_BRIDGE_INVALIDATION_THROTTLE_MS);
    await settle();
    expect(fake.listCalls()).toBe(2);

    sample = { ...syncing(5), deliveredSessions: 0 };
    await advance(RUNTIME_POLL_MS);
    await advance(LIVE_BRIDGE_INVALIDATION_THROTTLE_MS);
    await settle();
    expect(fake.listCalls()).toBe(3);
  });

  it("refreshes once more when the lane reports it caught up", async () => {
    const fake = cloudSource();
    sample = syncing(1);
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);

    sample = { ...syncing(0), backfilling: false, caughtUp: true };
    await advance(RUNTIME_POLL_MS);
    await settle();

    expect(fake.listCalls()).toBe(2);
  });

  it("issues no reads at all while the lane is quiet", async () => {
    const fake = cloudSource();
    sample = {
      ...syncing(0),
      backfilling: false,
      caughtUp: true,
      deliveredSessions: 40,
    };
    render(harness(fake.source));
    await settle();

    for (let tick = 0; tick < 10; tick += 1) {
      await advance(RUNTIME_POLL_MS);
    }

    expect(fake.listCalls()).toBe(1);
  });

  it("coalesces a fast-draining backfill into one refresh per throttle window", async () => {
    const fake = cloudSource();
    sample = syncing(50);
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);

    for (let owed = 49; owed >= 45; owed -= 1) {
      sample = syncing(owed);
      await advance(RUNTIME_POLL_MS);
    }
    await advance(LIVE_BRIDGE_INVALIDATION_THROTTLE_MS);
    await settle();

    expect(fake.listCalls()).toBe(3);
  });

  it("holds the refresh while the window is hidden and flushes it on re-show", async () => {
    const fake = cloudSource();
    sample = syncing(5);
    hiddenValue = true;
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);

    sample = syncing(3);
    await advance(RUNTIME_POLL_MS + LIVE_BRIDGE_INVALIDATION_THROTTLE_MS);
    await settle();
    expect(fake.listCalls()).toBe(1);

    hiddenValue = false;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(LIVE_BRIDGE_INVALIDATION_THROTTLE_MS);
    });
    await settle();

    expect(fake.listCalls()).toBe(2);
  });

  it("does not subscribe to the runtime-status poll with no Sessions read open", async () => {
    sample = syncing(5);
    render(harness(cloudSource().source, { withList: false }));
    await settle();
    for (let tick = 0; tick < 5; tick += 1) {
      await advance(RUNTIME_POLL_MS);
    }

    expect(getRuntimeStatus).not.toHaveBeenCalled();
  });

  it("converges every family the contract classifies, not a list of its own", async () => {
    const fake = cloudSource();
    const observed: ObservedRepositories = { repositories: [] };
    sample = syncing(5);
    render(harness(fake.source, { analytics: observed }));
    await settle();
    await advance(RUNTIME_POLL_MS);
    expect(observed.repositories).toEqual([PRE_SYNC_REPOSITORY]);

    sample = syncing(3);
    await advance(RUNTIME_POLL_MS);
    await settle();

    expect(observed.repositories).toEqual([POST_SYNC_REPOSITORY]);
  });

  it("leaves the facet alone when the lane does not move", async () => {
    const fake = cloudSource();
    const observed: ObservedRepositories = { repositories: [] };
    sample = {
      ...syncing(0),
      backfilling: false,
      caughtUp: true,
      deliveredSessions: 40,
    };
    render(harness(fake.source, { analytics: observed }));
    await settle();
    for (let tick = 0; tick < 10; tick += 1) {
      await advance(RUNTIME_POLL_MS);
    }
    await settle();

    expect(fake.analyticsCalls()).toBe(1);
    expect(observed.repositories).toEqual([PRE_SYNC_REPOSITORY]);
  });

  it("subscribes the lane poll for a Sessions read the old gate did not name", async () => {
    sample = syncing(5);
    render(
      harness(cloudSource().source, {
        withList: false,
        analytics: { repositories: [] },
      })
    );
    await settle();
    await advance(RUNTIME_POLL_MS);

    expect(getRuntimeStatus).toHaveBeenCalled();
  });

  it("treats an unmeasured lane as no movement", async () => {
    const fake = cloudSource();
    sample = { ...syncing(4), identified: false };
    render(harness(fake.source));
    await settle();
    await advance(RUNTIME_POLL_MS);

    sample = { ...syncing(2), identified: false };
    await advance(RUNTIME_POLL_MS);
    await settle();

    expect(fake.listCalls()).toBe(1);
  });
});

function syncing(owed: number): SyncSample {
  return {
    identified: true,
    pendingBackfillSessions: owed,
    pendingIncrementalSessions: 0,
    backfilling: owed > 0,
    caughtUp: false,
    deadLetteredSessions: 0,
  };
}

function cloudSource() {
  let listCalls = 0;
  let analyticsCalls = 0;
  const source: AgentSessionsDataSource = {
    scope: "http",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => {
      listCalls += 1;
      return Promise.resolve({
        items: [],
        total: 0,
        viewerScope: AgentSessionViewerScope.Self,
      });
    },
    detail: () => Promise.reject(new Error("unused")),
    usage: () => Promise.reject(new Error("unused")),
    analytics: () => {
      analyticsCalls += 1;
      return Promise.resolve(
        analyticsWithRepository(
          analyticsCalls === 1 ? PRE_SYNC_REPOSITORY : POST_SYNC_REPOSITORY
        )
      );
    },
    pageData: () => Promise.reject(new Error("unused")),
  };
  return {
    source,
    listCalls: () => listCalls,
    analyticsCalls: () => analyticsCalls,
  };
}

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

function ListProbe() {
  useAgentSessions({ limit: 25 });
  return null;
}

function AnalyticsProbe({ observed }: { observed: ObservedRepositories }) {
  const query = useAgentSessionAnalytics({});
  observed.repositories = (query.data?.byRepository ?? []).map(
    (row) => row.repositoryFullName
  );
  return null;
}

function harness(
  source: AgentSessionsDataSource,
  options?: {
    withList?: boolean;
    analytics?: ObservedRepositories;
  }
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <AppCoreStoryProviders>
      <QueryClientProvider client={client}>
        <AgentSessionsDataSourceProvider dataSource={source}>
          <CloudSessionsSyncBridge />
          {options?.withList === false ? null : <ListProbe />}
          {options?.analytics ? (
            <AnalyticsProbe observed={options.analytics} />
          ) : null}
        </AgentSessionsDataSourceProvider>
      </QueryClientProvider>
    </AppCoreStoryProviders>
  );
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await advance(1);
  }
}
