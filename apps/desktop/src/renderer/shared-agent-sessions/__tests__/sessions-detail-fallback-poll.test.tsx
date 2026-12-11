import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type {
  AgentSessionsChange,
  AgentSessionsDataSource,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsLiveBridge } from "@repo/app/agents/data-source/agent-sessions-live-bridge";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { useAgentSessionDetail } from "@repo/app/agents/hooks/use-agent-sessions";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDesktopSessionsListPollDefaults,
  DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS,
  DESKTOP_SESSIONS_HIDDEN_REFETCH_INTERVAL_MS,
} from "../sessions-list-poll-defaults";

const SESSION_ID = "alpha";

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

function liveDetailSource() {
  let cb: ((change: AgentSessionsChange) => void) | null = null;
  let detailCalls = 0;
  let name = "before sync";
  const source: AgentSessionsDataSource = {
    scope: "local",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => Promise.resolve({ items: [], total: 0, viewerScope: "self" }),
    detail: (id: string) => {
      detailCalls += 1;
      return Promise.resolve({ id, name } as AgentSessionDetail);
    },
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
    detailCalls: () => detailCalls,
    setName: (next: string) => {
      name = next;
    },
  };
}

function DetailProbe({
  onName,
}: Readonly<{ onName: (name?: string | null) => void }>) {
  const { data } = useAgentSessionDetail(SESSION_ID);
  onName(data?.name);
  return null;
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

function pollingClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
    },
  });
  applyDesktopSessionsListPollDefaults(client);
  return client;
}

function PollHarness({
  client,
  source,
  children,
}: Readonly<{
  client: QueryClient;
  source: AgentSessionsDataSource;
  children: ReactNode;
}>) {
  return (
    <AppCoreStoryProviders>
      <QueryClientProvider client={client}>
        <AgentSessionsDataSourceProvider dataSource={source}>
          <AgentSessionsLiveBridge />
          {children}
        </AgentSessionsDataSourceProvider>
      </QueryClientProvider>
    </AppCoreStoryProviders>
  );
}

function renderDetail(
  source: AgentSessionsDataSource,
  onName: (name?: string | null) => void
) {
  return render(
    <PollHarness client={pollingClient()} source={source}>
      <DetailProbe onName={onName} />
    </PollHarness>
  );
}

describe("desktop detail fallback poll (FEA-3481 G4 / AC-8)", () => {
  it("reflects a new sync on a hidden renderer within one hidden poll interval, without the bridge firing", async () => {
    const fake = liveDetailSource();
    let latestName: string | null | undefined;
    const onName = (name?: string | null) => {
      latestName = name;
    };

    hiddenValue = true;
    renderDetail(fake.source, onName);

    await settle();
    expect(fake.detailCalls()).toBe(1);
    expect(latestName).toBe("before sync");

    fake.setName("after sync");
    act(() => {
      fake.emit({ sessionId: SESSION_ID });
    });
    const afterEmit = fake.detailCalls();

    await advance(DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS);
    await settle();
    expect(fake.detailCalls()).toBe(afterEmit);
    expect(latestName).toBe("before sync");

    await advance(DESKTOP_SESSIONS_HIDDEN_REFETCH_INTERVAL_MS);
    await settle();
    expect(fake.detailCalls()).toBeGreaterThan(afterEmit);
    expect(latestName).toBe("after sync");
  });

  it("refetches an open detail on re-show and returns to the detail cadence (review cid 4185860589)", async () => {
    const fake = liveDetailSource();
    hiddenValue = true;
    renderDetail(fake.source, () => {});
    await settle();
    const whileHidden = fake.detailCalls();

    hiddenValue = false;
    act(() => {
      globalThis.dispatchEvent(new Event("visibilitychange"));
    });
    await settle();
    const afterShow = fake.detailCalls();
    expect(afterShow).toBeGreaterThan(whileHidden);

    await advance(DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS);
    await settle();
    expect(fake.detailCalls()).toBeGreaterThan(afterShow);
  });

  it("polls an open detail at the detail cadence while the renderer is visible", async () => {
    const fake = liveDetailSource();
    renderDetail(fake.source, () => {});
    await settle();
    const afterMount = fake.detailCalls();

    await advance(DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS);
    await settle();
    expect(fake.detailCalls()).toBeGreaterThan(afterMount);
  });

  it("does not poll a detail with no active observer (cost stays O(open details))", async () => {
    const fake = liveDetailSource();

    render(
      <PollHarness client={pollingClient()} source={fake.source}>
        {null}
      </PollHarness>
    );

    await advance(DESKTOP_SESSIONS_DETAIL_REFETCH_INTERVAL_MS * 3);
    expect(fake.detailCalls()).toBe(0);
  });
});
