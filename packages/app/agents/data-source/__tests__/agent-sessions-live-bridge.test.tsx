import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { QueryClient } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { agentSessionKeys } from "../../hooks/agent-session-keys";
import { useAgentSessionEventsPages } from "../../hooks/use-agent-session-events-pages";
import { useAgentSessions } from "../../hooks/use-agent-sessions";
import { firstSessionEventsPageParam } from "../../lib/session-events-pages";
import type {
  AgentSessionQueryFilters,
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

function liveFakeSource(withSubscribe: boolean) {
  let cb: ((change: AgentSessionsChange) => void) | null = null;
  let calls = 0;
  const source: AgentSessionsDataSource = {
    scope: "local",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: () => {
      calls += 1;
      return Promise.resolve({ items: [], total: calls, viewerScope: "self" });
    },
    detail: () => Promise.reject(new Error("unused")),
    usage: () => Promise.reject(new Error("unused")),
    analytics: () => Promise.reject(new Error("unused")),
    pageData: () => Promise.reject(new Error("unused")),
    ...(withSubscribe
      ? {
          subscribe: (onChange: (change: AgentSessionsChange) => void) => {
            cb = onChange;
            return () => {
              cb = null;
            };
          },
        }
      : {}),
  };
  return {
    source,
    emit: (change: AgentSessionsChange = {}) => cb?.(change),
    listCalls: () => calls,
  };
}

function ListProbe({
  filters = {},
}: Readonly<{ filters?: AgentSessionQueryFilters }>) {
  useAgentSessions(filters);
  return null;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderBridge(
  source: AgentSessionsDataSource,
  listFilters: AgentSessionQueryFilters = {}
) {
  return render(
    <AppCoreStoryProviders>
      <AgentSessionsDataSourceProvider dataSource={source}>
        <AgentSessionsLiveBridge />
        <ListProbe filters={listFilters} />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

describe("AgentSessionsLiveBridge", () => {
  it("invalidates the active list query after a throttled DB change", async () => {
    const fake = liveFakeSource(true);
    renderBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(1);

    fake.emit({ sessionId: "session-1" });
    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(2);
  });

  it("suppresses a second change within the throttle window until the boundary", async () => {
    const fake = liveFakeSource(true);
    renderBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(1);

    fake.emit({ sessionId: "a" });
    await advance(1);
    expect(fake.listCalls()).toBe(2);

    fake.emit({ sessionId: "b" });
    await advance(INVALIDATION_THROTTLE_MS / 2);
    expect(fake.listCalls()).toBe(2);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(3);
  });

  it("collapses a burst of changes into a single refetch", async () => {
    const fake = liveFakeSource(true);
    renderBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(1);

    fake.emit({});
    fake.emit({ sessionId: "a" });
    fake.emit({ sessionId: "b" });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(fake.listCalls()).toBe(2);
  });

  it("defers invalidation while hidden and flushes on re-show", async () => {
    hiddenValue = true;
    const fake = liveFakeSource(true);
    renderBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(1);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(1);

    hiddenValue = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(INVALIDATION_THROTTLE_MS);
    expect(fake.listCalls()).toBe(2);
  });

  it("is a no-op for a source without subscribe", async () => {
    const fake = liveFakeSource(false);
    renderBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS * 2);
    expect(fake.listCalls()).toBe(1);
  });

  it("keeps refreshing after a failed refetch (recovers on the next change)", async () => {
    let calls = 0;
    let emitChange: (change: AgentSessionsChange) => void = () => undefined;
    const source: AgentSessionsDataSource = {
      scope: "local",
      listPage: () => Promise.reject(new Error("listPage unused")),
      listGroups: () => Promise.reject(new Error("listGroups unused")),

      list: () => {
        calls += 1;
        if (calls === 2) {
          return Promise.reject(new Error("transient source failure"));
        }
        return Promise.resolve({
          items: [],
          total: calls,
          viewerScope: "self",
        });
      },
      detail: () => Promise.reject(new Error("unused")),
      usage: () => Promise.reject(new Error("unused")),
      analytics: () => Promise.reject(new Error("unused")),
      pageData: () => Promise.reject(new Error("unused")),
      subscribe: (onChange) => {
        emitChange = onChange;
        return () => {
          emitChange = () => undefined;
        };
      },
    };
    renderBridge(source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(calls).toBe(1);

    emitChange({});
    await advance(INVALIDATION_THROTTLE_MS);
    expect(calls).toBe(2);

    emitChange({});
    await advance(INVALIDATION_THROTTLE_MS);
    expect(calls).toBe(3);
  });

  it("retains selected-user filters through live refresh and recovery", async () => {
    const capturedFilters: AgentSessionQueryFilters[] = [];
    let calls = 0;
    let emitChange: (change: AgentSessionsChange) => void = () => undefined;
    const source: AgentSessionsDataSource = {
      scope: "local",
      listPage: () => Promise.reject(new Error("listPage unused")),
      listGroups: () => Promise.reject(new Error("listGroups unused")),
      list: (filters) => {
        calls += 1;
        capturedFilters.push(filters);
        if (calls === 2) {
          return Promise.reject(new Error("transient source failure"));
        }
        return Promise.resolve({
          items: [],
          total: calls,
          viewerScope: "self",
        });
      },
      detail: () => Promise.reject(new Error("unused")),
      usage: () => Promise.reject(new Error("unused")),
      analytics: () => Promise.reject(new Error("unused")),
      pageData: () => Promise.reject(new Error("unused")),
      subscribe: (onChange) => {
        emitChange = onChange;
        return () => {
          emitChange = () => undefined;
        };
      },
    };
    renderBridge(source, { userId: "user-1" });

    await advance(INVALIDATION_THROTTLE_MS);
    emitChange({ sessionId: "matching-user-session" });
    await advance(INVALIDATION_THROTTLE_MS);
    emitChange({ sessionId: "other-user-session" });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(capturedFilters).toEqual([
      { userId: "user-1" },
      { userId: "user-1" },
      { userId: "user-1" },
    ]);
  });
});

describe("AgentSessionsLiveBridge invalidation scoping", () => {
  let invalidateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    invalidateSpy = vi.spyOn(QueryClient.prototype, "invalidateQueries");
  });

  afterEach(() => {
    invalidateSpy.mockRestore();
  });

  function invalidatedKeys(): string[] {
    const keys: string[] = [];
    for (const call of invalidateSpy.mock.calls) {
      const filters = (call as unknown[])[0] as
        | { queryKey?: unknown }
        | undefined;
      if (Array.isArray(filters?.queryKey)) {
        keys.push(JSON.stringify(filters.queryKey));
      }
    }
    return keys;
  }

  it("scopes a sessionId change to the converging prefixes plus that one detail", async () => {
    const fake = liveFakeSource(true);
    renderBridge(fake.source);
    await advance(INVALIDATION_THROTTLE_MS);
    invalidateSpy.mockClear();

    fake.emit({ sessionId: "s1" });
    await advance(INVALIDATION_THROTTLE_MS);

    const keys = invalidatedKeys();
    expect(keys).toContain(JSON.stringify(agentSessionKeys.lists()));
    expect(keys).toContain(JSON.stringify(agentSessionKeys.usages()));

    expect(keys).toContain(JSON.stringify(agentSessionKeys.pageDataRoot()));

    expect(keys).toContain(
      JSON.stringify(agentSessionKeys.detail("local", "s1"))
    );

    expect(keys).toContain(JSON.stringify(agentSessionKeys.analyticsRoot()));

    expect(keys).not.toContain(JSON.stringify(agentSessionKeys.details()));
  });

  it("expands a {} change to every converging prefix plus all details", async () => {
    const fake = liveFakeSource(true);
    renderBridge(fake.source);
    await advance(INVALIDATION_THROTTLE_MS);
    invalidateSpy.mockClear();

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    const keys = invalidatedKeys();
    expect(keys).toContain(JSON.stringify(agentSessionKeys.lists()));
    expect(keys).toContain(JSON.stringify(agentSessionKeys.usages()));
    expect(keys).toContain(JSON.stringify(agentSessionKeys.pageDataRoot()));
    expect(keys).toContain(JSON.stringify(agentSessionKeys.details()));

    expect(keys).toContain(JSON.stringify(agentSessionKeys.analyticsRoot()));

    expect(keys).not.toContain(JSON.stringify(agentSessionKeys.transcripts()));
  });
});

/**
 * ISS-9857: the walk past a detail's event prefix is `enabled: false`, so an
 * invalidation marks it and never refetches it — and a tail append that leaves
 * the prefix boundary unchanged re-keys nothing. The bridge reopens an
 * exhausted walk at its last page on a scoped change (ISS-14591) and resets
 * every walk on a broad one, so a session at exhaustion reports more to load.
 */
describe("AgentSessionsLiveBridge events-page walk reset", () => {
  const FIRST_CURSOR = "first-cursor";
  const exhaustedWalk = {
    pages: [{ events: [] }],
    pageParams: [firstSessionEventsPageParam(FIRST_CURSOR)],
  };

  function WalkProbe({
    sessionId,
    onState,
  }: Readonly<{
    sessionId: string;
    onState: (sessionId: string, state: { hasMore: boolean }) => void;
  }>) {
    const walk = useAgentSessionEventsPages({
      sessionId,
      firstCursor: FIRST_CURSOR,
      walk: false,
    });
    onState(sessionId, { hasMore: walk.hasMore });
    return null;
  }

  function renderWalks(source: AgentSessionsDataSource, sessionIds: string[]) {
    const latest = new Map<string, { hasMore: boolean }>();
    render(
      <AppCoreStoryProviders
        queryData={sessionIds.map((sessionId) => [
          agentSessionKeys.eventsPages(source.scope, sessionId, FIRST_CURSOR),
          exhaustedWalk,
        ])}
      >
        <AgentSessionsDataSourceProvider dataSource={source}>
          <AgentSessionsLiveBridge />
          {sessionIds.map((sessionId) => (
            <WalkProbe
              key={sessionId}
              onState={(id, state) => latest.set(id, state)}
              sessionId={sessionId}
            />
          ))}
        </AgentSessionsDataSourceProvider>
      </AppCoreStoryProviders>
    );
    return { hasMore: (sessionId: string) => latest.get(sessionId)?.hasMore };
  }

  it("reopens only the changed session's exhausted walk on a scoped change", async () => {
    const fake = liveFakeSource(true);
    const walks = renderWalks(fake.source, ["s1", "s2"]);
    await advance(INVALIDATION_THROTTLE_MS);
    expect(walks.hasMore("s1")).toBe(false);
    expect(walks.hasMore("s2")).toBe(false);

    fake.emit({ sessionId: "s1" });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(walks.hasMore("s1")).toBe(true);
    expect(walks.hasMore("s2")).toBe(false);
  });

  it("resets every exhausted walk on a broad change", async () => {
    const fake = liveFakeSource(true);
    const walks = renderWalks(fake.source, ["s1", "s2"]);
    await advance(INVALIDATION_THROTTLE_MS);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(walks.hasMore("s1")).toBe(true);
    expect(walks.hasMore("s2")).toBe(true);
  });

  it("re-reads only the last page of a running walk on a scoped change, keeping the pages before it", async () => {
    const fake = liveFakeSource(true);
    const tailCursor = "tail-cursor";
    const eventsPage = vi.fn((_request: { cursor?: string }) =>
      Promise.resolve<AgentSessionEventsPage>({ events: [] })
    );
    const source: AgentSessionsDataSource = { ...fake.source, eventsPage };
    const pageCounts: number[] = [];
    function RunningWalkProbe() {
      const walk = useAgentSessionEventsPages({
        sessionId: "s1",
        firstCursor: FIRST_CURSOR,
        walk: true,
      });
      pageCounts.push(walk.pages.length);
      return null;
    }
    render(
      <AppCoreStoryProviders
        queryData={[
          [
            agentSessionKeys.eventsPages(source.scope, "s1", FIRST_CURSOR),
            {
              pages: [{ events: [], nextCursor: tailCursor }, { events: [] }],
              pageParams: [
                firstSessionEventsPageParam(FIRST_CURSOR),
                firstSessionEventsPageParam(tailCursor),
              ],
            },
          ],
        ]}
      >
        <AgentSessionsDataSourceProvider dataSource={source}>
          <AgentSessionsLiveBridge />
          <RunningWalkProbe />
        </AgentSessionsDataSourceProvider>
      </AppCoreStoryProviders>
    );
    await advance(INVALIDATION_THROTTLE_MS);
    expect(eventsPage).not.toHaveBeenCalled();

    fake.emit({ sessionId: "s1" });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(eventsPage.mock.calls.map(([request]) => request.cursor)).toEqual([
      tailCursor,
    ]);
    expect(Math.min(...pageCounts)).toBe(1);
    expect(pageCounts.at(-1)).toBe(2);
  });
});
