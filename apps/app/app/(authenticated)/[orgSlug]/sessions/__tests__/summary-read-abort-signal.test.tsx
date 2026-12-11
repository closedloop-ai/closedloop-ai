import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { useAgentSessionUsage } from "@repo/app/agents/hooks/use-agent-sessions";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreAdapterProvider } from "@/lib/app-core-adapters";

const SEVEN_DAY_START = "2026-08-20T00:00:00.000Z";
const THIRTY_DAY_START = "2026-07-28T00:00:00.000Z";
const USAGE_PATH = "/agent-sessions/usage";
const LOCAL_TRUSTED_IDENTITY = {
  orgId: "org_iss7852",
  orgSlug: "iss7852",
  userId: "user_iss7852",
};

type RecordedRequest = { url: string; signal: AbortSignal | null | undefined };

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubPlatformFetch(recorded: RecordedRequest[]) {
  vi.stubGlobal(
    "fetch",
    (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const signal = init?.signal;
      recorded.push({ url: String(input), signal });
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
    }
  );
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

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return (
    <AppCoreAdapterProvider localTrustedAuthIdentity={LOCAL_TRUSTED_IDENTITY}>
      <QueryClientProvider client={client}>
        <HttpSourceProvider>{children}</HttpSourceProvider>
      </QueryClientProvider>
    </AppCoreAdapterProvider>
  );
}

describe("the web Sessions summary read aborts a superseded range (ISS-7852)", () => {
  it("aborts at the platform fetch the web shell leaves in place", async () => {
    const recorded: RecordedRequest[] = [];
    stubPlatformFetch(recorded);

    const { rerender } = renderHook(
      ({ startDate }: { startDate: string }) =>
        useAgentSessionUsage({ startDate }),
      {
        initialProps: { startDate: SEVEN_DAY_START },
        wrapper: Wrapper,
      }
    );

    await waitFor(() =>
      expect(recorded.some((request) => request.url.includes(USAGE_PATH))).toBe(
        true
      )
    );
    const superseded = recorded.find((request) =>
      request.url.includes(USAGE_PATH)
    );
    expect(superseded?.signal?.aborted).toBe(false);

    rerender({ startDate: THIRTY_DAY_START });

    await waitFor(() => expect(superseded?.signal?.aborted).toBe(true));
  });
});
