import type {
  AgentSessionsDataSource,
  AgentSessionsReadOptions,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { agentSessionKeys } from "../agent-session-keys";
import {
  useAgentSessionAnalytics,
  useAgentSessionsPageData,
  useAgentSessionUsage,
} from "../use-agent-sessions";

const SEVEN_DAY_START = "2026-08-20T00:00:00.000Z";
const THIRTY_DAY_START = "2026-07-28T00:00:00.000Z";
const USAGE_PATH = "/agent-sessions/usage";
const LIST_PATH = "/agent-sessions";
const ANALYTICS_PATH = "/agent-sessions/analytics";
const ANALYTICS_BODY = { byRepository: [] };

type RecordedRequest = {
  pathname: string;
  signal: AbortSignal | null | undefined;
};

function createHangingTransport(recorded: RecordedRequest[]) {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    recorded.push({ pathname: new URL(String(input)).pathname, signal });
    return new Promise<Response>((_resolve, reject) => {
      const onAbort = () => {
        const error = new Error("The operation was aborted.");
        error.name = "AbortError";
        reject(error);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  };
}

function HttpSourceProvider({ children }: { children: ReactNode }) {
  const api = useApiClient();
  return (
    <AgentSessionsDataSourceProvider
      dataSource={createHttpAgentSessionsDataSource(api)}
    >
      {children}
    </AgentSessionsDataSourceProvider>
  );
}

function createAnswerOnceTransport(recorded: RecordedRequest[]) {
  const hang = createHangingTransport(recorded);
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (recorded.length > 0) {
      return hang(input, init);
    }
    recorded.push({
      pathname: new URL(String(input)).pathname,
      signal: init?.signal,
    });
    return Promise.resolve(
      new Response(JSON.stringify({ success: true, data: ANALYTICS_BODY }), {
        status: 200,
      })
    );
  };
}

function createAbortSignalWrapper(
  recorded: RecordedRequest[],
  overrides: { client?: QueryClient; transport?: ApiAdapter["fetch"] } = {}
) {
  const client = overrides.client ?? createTestQueryClient();
  const adapter: ApiAdapter = {
    resolveApiOrigin: () => "http://sessions.test",
    fetch: overrides.transport ?? createHangingTransport(recorded),
  };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={adapter}>
            <HttpSourceProvider>{children}</HttpSourceProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    );
  };
}

function requestFor(
  recorded: RecordedRequest[],
  pathname: string
): RecordedRequest | undefined {
  return recorded.find((request) => request.pathname === pathname);
}

function requestsFor(
  recorded: RecordedRequest[],
  pathname: string
): RecordedRequest[] {
  return recorded.filter((request) => request.pathname === pathname);
}

describe("the superseded Sessions summary read aborts at a signal-honoring transport (ISS-7852)", () => {
  it("aborts the standalone usage request when the range is superseded — the hook the web Sessions page reads through", async () => {
    const recorded: RecordedRequest[] = [];
    const { rerender } = renderHook(
      ({ startDate }: { startDate: string }) =>
        useAgentSessionUsage({ startDate }),
      {
        initialProps: { startDate: SEVEN_DAY_START },
        wrapper: createAbortSignalWrapper(recorded),
      }
    );

    await waitFor(() => expect(requestFor(recorded, USAGE_PATH)).toBeDefined());
    const superseded = requestFor(recorded, USAGE_PATH);
    expect(superseded?.signal?.aborted).toBe(false);

    rerender({ startDate: THIRTY_DAY_START });

    await waitFor(() => expect(superseded?.signal?.aborted).toBe(true));
  });

  it("aborts the combined pageData request when the range is superseded — the hook the desktop Sessions view reads through", async () => {
    const recorded: RecordedRequest[] = [];
    const { rerender } = renderHook(
      ({ startDate }: { startDate: string }) =>
        useAgentSessionsPageData({ startDate }),
      {
        initialProps: { startDate: SEVEN_DAY_START },
        wrapper: createAbortSignalWrapper(recorded),
      }
    );

    await waitFor(() => expect(requestFor(recorded, LIST_PATH)).toBeDefined());
    await waitFor(() => expect(requestFor(recorded, USAGE_PATH)).toBeDefined());
    const supersededList = requestFor(recorded, LIST_PATH);
    const supersededUsage = requestFor(recorded, USAGE_PATH);
    expect(supersededList?.signal?.aborted).toBe(false);
    expect(supersededUsage?.signal?.aborted).toBe(false);

    rerender({ startDate: THIRTY_DAY_START });

    await waitFor(() => expect(supersededList?.signal?.aborted).toBe(true));
    expect(supersededUsage?.signal?.aborted).toBe(true);
  });
});

describe("the superseded Sessions analytics read is aborted (ISS-9741)", () => {
  it("aborts the analytics request at the transport when the range is superseded", async () => {
    const recorded: RecordedRequest[] = [];
    const { rerender } = renderHook(
      ({ startDate }: { startDate: string }) =>
        useAgentSessionAnalytics({ startDate }),
      {
        initialProps: { startDate: SEVEN_DAY_START },
        wrapper: createAbortSignalWrapper(recorded),
      }
    );

    await waitFor(() =>
      expect(requestFor(recorded, ANALYTICS_PATH)).toBeDefined()
    );
    const superseded = requestFor(recorded, ANALYTICS_PATH);
    expect(superseded?.signal?.aborted).toBe(false);

    rerender({ startDate: THIRTY_DAY_START });

    await waitFor(() => expect(superseded?.signal?.aborted).toBe(true));
  });

  it("aborts a flush-superseded analytics refetch without painting an error over the held data", async () => {
    const recorded: RecordedRequest[] = [];
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const { result } = renderHook(
      () => useAgentSessionAnalytics({ startDate: SEVEN_DAY_START }),
      {
        wrapper: createAbortSignalWrapper(recorded, {
          client,
          transport: createAnswerOnceTransport(recorded),
        }),
      }
    );

    await waitFor(() => expect(result.current.data).toEqual(ANALYTICS_BODY));

    client.refetchQueries({ queryKey: agentSessionKeys.analyticsRoot() });
    await waitFor(() =>
      expect(requestsFor(recorded, ANALYTICS_PATH)).toHaveLength(2)
    );
    const superseded = requestsFor(recorded, ANALYTICS_PATH)[1];
    expect(superseded?.signal?.aborted).toBe(false);

    client.refetchQueries({ queryKey: agentSessionKeys.analyticsRoot() });

    await waitFor(() => expect(superseded?.signal?.aborted).toBe(true));
    expect(result.current.isError).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual(ANALYTICS_BODY);
  });
});

const PROBE_SCOPE = "probe";

function pending<T>(): Promise<T> {
  return new Promise<T>(() => {});
}

function createProbeSource(
  cancelsInFlightReads: boolean,
  analyticsCalls: (AgentSessionsReadOptions | undefined)[]
): AgentSessionsDataSource {
  return {
    scope: PROBE_SCOPE,
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    cancelsInFlightReads,
    list: () => pending(),
    detail: () => pending(),
    usage: () => pending(),
    pageData: () => pending(),
    analytics: (_filters, options) => {
      analyticsCalls.push(options);
      return pending();
    },
  };
}

function createProbeWrapper(
  client: QueryClient,
  source: AgentSessionsDataSource
) {
  const adapter: ApiAdapter = {
    resolveApiOrigin: () => "http://sessions.test",
    fetch: () => pending(),
  };
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={adapter}>
            <AgentSessionsDataSourceProvider dataSource={source}>
              {children}
            </AgentSessionsDataSourceProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </QueryClientProvider>
    );
  };
}

function createRetainingClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 60_000 } },
  });
}

function renderAnalyticsProbe(
  client: QueryClient,
  source: AgentSessionsDataSource
) {
  return renderHook(
    () => useAgentSessionAnalytics({ startDate: SEVEN_DAY_START }),
    { wrapper: createProbeWrapper(client, source) }
  );
}

describe("the analytics read claims cancellation only where it works (ISS-9741)", () => {
  it("hands no signal at all to a source that cannot cancel", async () => {
    const calls: (AgentSessionsReadOptions | undefined)[] = [];
    const source = createProbeSource(false, calls);

    renderAnalyticsProbe(createRetainingClient(), source);
    await waitFor(() => expect(calls).toHaveLength(1));

    expect(calls[0]).toBeUndefined();
  });

  it("keeps query-core's in-flight dedupe across an unmount when the source cannot cancel", async () => {
    const calls: (AgentSessionsReadOptions | undefined)[] = [];
    const client = createRetainingClient();
    const source = createProbeSource(false, calls);

    const first = renderAnalyticsProbe(client, source);
    await waitFor(() => expect(calls).toHaveLength(1));

    first.unmount();
    const second = renderAnalyticsProbe(client, source);
    await waitFor(() => expect(second.result.current.isFetching).toBe(true));

    expect(calls).toHaveLength(1);
  });

  it("hands the signal to a source that can cancel, and pays the re-read that buys", async () => {
    const calls: (AgentSessionsReadOptions | undefined)[] = [];
    const client = createRetainingClient();
    const source = createProbeSource(true, calls);

    const first = renderAnalyticsProbe(client, source);
    await waitFor(() => expect(calls).toHaveLength(1));
    const signal = calls[0]?.signal;
    expect(signal).toBeDefined();
    expect(signal?.aborted).toBe(false);

    first.unmount();
    await waitFor(() => expect(signal?.aborted).toBe(true));

    renderAnalyticsProbe(client, source);
    await waitFor(() => expect(calls).toHaveLength(2));
  });
});
